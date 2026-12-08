//! The signing policy: combines what the decoders found in the exact bytes, the one
//! simulation that counts, the findings of verified risk verdicts and the app's own cautions
//! into a summary and an outcome. Anything that is missing or cannot be checked makes the
//! outcome harder to sign, never easier.

use alloy_primitives::{Address, U256};

use super::chain::{self, Chain};
use super::types::{
    Amount, ApprovalChange, ApprovalStandard, Asset, AssetInfo, MAX_ASSETS, PolicyOutcome,
    ReasonCode, Requester, SignContext, SignError, SignRequest, Simulation, SimulationStatus,
    Summary, SummaryKind, SummaryLine, TokenTransfer, TransactionSummary,
};
use super::verdict::{Approval, CountedSimulation, Delta, Outcome};
use super::{format, revert, text};
use crate::decode::{
    self, Call, DecodeContext, Refusal, Severity, TransactionFields, decode_calldata,
};
use crate::input::display::sanitize;
use crate::reason::Level;

/// Amounts of at least 2^255 in a `uint256` field are unlimited.
const UNLIMITED_BITS: usize = 256;
/// Amounts of at least 2^159 in a Permit2 `uint160` field are unlimited.
const UNLIMITED_PERMIT2_BITS: usize = 160;
/// A fee cap above ten times the base fee plus this many wei is absurd.
const FEE_HEADROOM_WEI: u64 = 2_000_000_000;
const FEE_MULTIPLE: u64 = 10;
const NATIVE_DECIMALS: u8 = 18;
/// ERC-20 `transfer(address,uint256)` calldata is a selector and two words, nothing more.
const ERC20_TRANSFER_LEN: usize = 4 + 32 + 32;
const MAX_DOMAIN_LEN: usize = 253;
const MAX_SYMBOL_CHARS: usize = 32;

/// Everything the policy reads. `risk` holds the reasons of risk and intent verdicts the
/// caller has already verified; the policy cannot tell where they came from. `prepare` fills
/// it from the simulation that counts, so nothing unverified can reach it.
#[derive(Debug, Clone, Copy)]
pub struct Inputs<'a> {
    pub request: &'a SignRequest,
    pub context: &'a SignContext,
    /// The signer's address.
    pub from: Address,
    /// The later of the system clock and the newest block timestamp.
    pub now: u64,
    pub simulation: Option<&'a CountedSimulation>,
    pub risk: &'a [ReasonCode],
}

/// Builds the summary and the outcome.
///
/// # Errors
///
/// `Refused` when the bytes cannot be read at all or the context is invalid. A request that
/// is read but not signable is `Ok` with a blocked outcome, so the sheet can show why.
pub fn evaluate(inputs: &Inputs<'_>) -> Result<(Summary, PolicyOutcome), SignError> {
    validate(inputs.context)?;
    let mut builder = Builder::new(inputs);
    match inputs.request {
        SignRequest::Transaction { tx, .. } => builder.transaction(tx)?,
        SignRequest::PersonalMessage { message, .. } => builder.personal_message(message)?,
        SignRequest::TypedData { json, .. } => builder.typed_data(json)?,
    }
    builder.cautions_and_risk();
    Ok(builder.finish())
}

fn invalid_context() -> SignError {
    SignError::Refused {
        reasons: vec![ReasonCode::MalformedInput],
    }
}

fn validate(context: &SignContext) -> Result<(), SignError> {
    let domain_ok = match &context.requester {
        Requester::Wallet => true,
        Requester::Dapp { domain } => is_domain(domain),
    };
    let ok = domain_ok
        && context.assets.len() <= MAX_ASSETS
        && context.client_cautions.iter().all(|c| c.raised_by_app());
    if ok { Ok(()) } else { Err(invalid_context()) }
}

/// Lowercase ASCII labels, as the app hands over a WalletConnect peer host.
fn is_domain(domain: &str) -> bool {
    !domain.is_empty()
        && domain.len() <= MAX_DOMAIN_LEN
        && !domain.starts_with(['.', '-'])
        && !domain.ends_with(['.', '-'])
        && !domain.contains("..")
        && domain
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
}

/// Distinct reasons in the order they were found.
#[derive(Default)]
struct Reasons {
    found: Vec<ReasonCode>,
    /// Typed data has no simulation to fall back on, so a grant whose spender could not be
    /// checked is judged like one to a spender known to be unknown.
    strict_grants: bool,
}

impl Reasons {
    fn add(&mut self, reason: ReasonCode) {
        if !self.found.contains(&reason) {
            self.found.push(reason);
        }
    }

    /// Most severe first, then registry order, so the same findings always read the same.
    fn sorted(&self) -> Vec<ReasonCode> {
        let mut sorted = self.found.clone();
        sorted.sort_by_key(|r| {
            let position = ReasonCode::ALL.iter().position(|c| c == r);
            (std::cmp::Reverse(r.level()), position)
        });
        sorted
    }

    fn level(&self) -> Option<Level> {
        let highest = self.found.iter().map(|r| r.level()).max();
        if self.generous_grant_to_unvouched_spender() {
            highest.max(Some(Level::Red))
        } else {
            highest
        }
    }

    /// The one rule that combines codes: an unlimited or long-lived grant is only a caution
    /// for a spender Vigil can vouch for. The server's risk engine applies the same rule,
    /// but only the codes cross the wire, so the level has to be rebuilt here.
    fn generous_grant_to_unvouched_spender(&self) -> bool {
        let has = |wanted: &[ReasonCode]| self.found.iter().any(|r| wanted.contains(r));
        let unvouched: &[ReasonCode] = if self.strict_grants {
            &[
                ReasonCode::SpenderUnknown,
                ReasonCode::SpenderYoung,
                ReasonCode::UnverifiedContract,
                ReasonCode::VerdictUnavailable,
            ]
        } else {
            &[
                ReasonCode::SpenderUnknown,
                ReasonCode::SpenderYoung,
                ReasonCode::UnverifiedContract,
            ]
        };
        has(&[ReasonCode::UnlimitedApproval, ReasonCode::FarExpiry]) && has(unvouched)
    }
}

struct Builder<'a> {
    inputs: &'a Inputs<'a>,
    chain: Option<Chain>,
    decode_ctx: DecodeContext<'static>,
    reasons: Reasons,
    lines: Vec<SummaryLine>,
    kind: SummaryKind,
    transaction: Option<TransactionSummary>,
    message: Option<String>,
    simulation: Option<Simulation>,
    /// Set for a plain native or exact ERC-20 send whose result matched its simulation.
    verified_send: bool,
}

impl<'a> Builder<'a> {
    fn new(inputs: &'a Inputs<'a>) -> Self {
        let chain_id = inputs.request.chain_id();
        let chain = chain::lookup(chain_id);
        let mut reasons = Reasons::default();
        if chain.is_none() {
            reasons.add(ReasonCode::UnknownChain);
        }
        Self {
            inputs,
            chain,
            decode_ctx: DecodeContext::new(chain_id, inputs.now, inputs.from),
            reasons,
            lines: Vec::new(),
            kind: SummaryKind::Transaction,
            transaction: None,
            message: None,
            simulation: None,
            verified_send: false,
        }
    }

    /// Takes a decoder's findings, or its refusal. A request that cannot be read at all is an
    /// error; any other refusal still gets a sheet that says why.
    fn absorb(&mut self, decoded: Result<decode::Summary, Refusal>) -> Result<(), SignError> {
        match decoded {
            Ok(summary) => {
                for item in summary.items {
                    if let Some(reason) = item.reason {
                        self.reasons.add(reason);
                    }
                    self.lines.push(item);
                }
                Ok(())
            }
            Err(refusal) => {
                if refusal
                    .reasons
                    .iter()
                    .any(|r| matches!(r, ReasonCode::MalformedInput | ReasonCode::InputTooLarge))
                {
                    return Err(SignError::Refused {
                        reasons: refusal.reasons,
                    });
                }
                for reason in refusal.reasons {
                    self.reasons.add(reason);
                }
                Ok(())
            }
        }
    }

    fn personal_message(&mut self, message: &[u8]) -> Result<(), SignError> {
        self.kind = SummaryKind::PersonalMessage;
        self.reasons.add(ReasonCode::PersonalMessage);
        let decoded = decode::decode_personal_message(message);
        let readable = decoded.is_ok();
        self.absorb(decoded)?;
        if readable {
            self.message = decode::readable_message(message).ok();
        }
        Ok(())
    }

    fn typed_data(&mut self, json: &[u8]) -> Result<(), SignError> {
        self.kind = SummaryKind::TypedData;
        self.reasons.strict_grants = true;
        if self.inputs.simulation.is_none() {
            self.reasons.add(ReasonCode::VerdictUnavailable);
        }
        self.absorb(decode::decode_typed_data(&self.decode_ctx, json))
    }

    fn transaction(&mut self, tx: &[u8]) -> Result<(), SignError> {
        self.kind = SummaryKind::Transaction;
        let fields = decode::transaction_fields(tx);
        self.absorb(decode::decode_transaction(&self.decode_ctx, tx))?;
        let Ok(fields) = fields else {
            return Ok(());
        };
        let send = Send::of(&fields);
        self.transaction = Some(self.transaction_summary(&fields, &send));
        match send {
            Send::Contract => {
                self.reasons.add(ReasonCode::ContractCall);
            }
            Send::Token { token, .. } if !self.is_listed(token) => {
                self.reasons.add(ReasonCode::UnknownTokenOutflow);
            }
            Send::Native { .. } | Send::Token { .. } => {}
        }
        self.fee_checks(&fields);
        self.apply_simulation(&send);
        Ok(())
    }

    fn is_listed(&self, token: Address) -> bool {
        self.asset_info(token).is_some_and(|a| a.listed)
    }

    fn asset_info(&self, token: Address) -> Option<&'a AssetInfo> {
        self.inputs.context.assets.iter().find(|a| a.token == token)
    }

    fn native_symbol(&self) -> Option<&'static str> {
        self.chain.map(|c| c.native_symbol)
    }

    fn amount(&self, asset: Asset, negative: bool, magnitude: U256) -> Amount {
        let display = match &asset {
            Asset::Native => self.native_symbol().and_then(|symbol| {
                format::signed_units(negative, magnitude, NATIVE_DECIMALS, symbol)
            }),
            Asset::Erc20 { token } => self.asset_info(*token).and_then(|info| {
                let symbol = sanitize(&info.symbol, MAX_SYMBOL_CHARS);
                // A symbol with hidden characters could pass for another token's.
                if symbol.flags.is_suspicious() || symbol.text.is_empty() {
                    return None;
                }
                format::signed_units(negative, magnitude, info.decimals, &symbol.text)
            }),
            Asset::Erc721 { .. } | Asset::Erc1155 { .. } => None,
        };
        let sign = if negative { "-" } else { "" };
        Amount {
            asset,
            raw: format!("{sign}{magnitude}"),
            display,
        }
    }

    fn transaction_summary(&self, f: &TransactionFields, send: &Send) -> TransactionSummary {
        let fee_cap = f.max_fee_per_gas.saturating_mul(U256::from(f.gas_limit));
        TransactionSummary {
            to: f.to,
            value: self.amount(Asset::Native, false, f.value),
            transfer: match send {
                Send::Token {
                    token,
                    recipient,
                    amount,
                } => Some(TokenTransfer {
                    recipient: *recipient,
                    amount: self.amount(Asset::Erc20 { token: *token }, false, *amount),
                }),
                _ => None,
            },
            data: f.data.clone(),
            nonce: f.nonce,
            gas_limit: f.gas_limit,
            max_fee_per_gas: f.max_fee_per_gas,
            max_priority_fee_per_gas: f.max_priority_fee_per_gas,
            fee_cap: self.amount(Asset::Native, false, fee_cap),
            l1_fee_estimate: self
                .inputs
                .context
                .l1_fee_estimate
                .map(|fee| self.amount(Asset::Native, false, fee)),
        }
    }

    /// Fee and gas limit are judged against every source of the latest block that is
    /// available, so one honest source cannot be outvoted by a missing or lying one.
    fn fee_checks(&mut self, f: &TransactionFields) {
        let head = self.inputs.context.head.as_ref();
        let simulated = self.inputs.simulation;
        let base_fees = head
            .map(|h| h.base_fee_per_gas)
            .into_iter()
            .chain(simulated.map(|s| s.base_fee_per_gas));
        let fee_absurd = base_fees.into_iter().any(|base| {
            let limit = base
                .saturating_mul(U256::from(FEE_MULTIPLE))
                .saturating_add(U256::from(FEE_HEADROOM_WEI));
            f.max_fee_per_gas > limit
        });
        if fee_absurd {
            self.reasons.add(ReasonCode::FeeAbsurd);
        }
        let block_limits = head
            .map(|h| h.gas_limit)
            .into_iter()
            .chain(simulated.map(|s| s.block_gas_limit));
        if block_limits.into_iter().any(|limit| f.gas_limit > limit) {
            self.reasons.add(ReasonCode::GasLimitAbsurd);
        }
    }

    fn apply_simulation(&mut self, send: &Send) {
        let Some(sim) = self.inputs.simulation else {
            self.reasons.add(ReasonCode::VerdictUnavailable);
            return;
        };
        match &sim.outcome {
            Outcome::Failed => self.reasons.add(ReasonCode::SimulationFailed),
            Outcome::Reverted(_) => self.reasons.add(ReasonCode::SimulationReverted),
            Outcome::Success => {
                if let Some(expected) = self.expected_delta(send) {
                    if sim.approvals.is_empty() && sim.deltas.as_slice() == [expected] {
                        self.verified_send = true;
                    } else {
                        self.reasons.add(ReasonCode::DeltaMismatch);
                    }
                }
            }
        }
        self.simulation = Some(self.simulation_summary(sim));
    }

    /// The single change a plain send must show: the sent asset, minus the sent amount.
    fn expected_delta(&self, send: &Send) -> Option<Delta> {
        match *send {
            Send::Native { value } => Some(Delta {
                asset: Asset::Native,
                negative: true,
                magnitude: value,
            }),
            Send::Token { token, amount, .. } => Some(Delta {
                asset: Asset::Erc20 { token },
                negative: true,
                magnitude: amount,
            }),
            Send::Contract => None,
        }
    }

    fn simulation_summary(&self, sim: &CountedSimulation) -> Simulation {
        let status = match &sim.outcome {
            Outcome::Success => SimulationStatus::Success,
            Outcome::Reverted(data) => SimulationStatus::Reverted {
                reason: revert::reason(data),
            },
            Outcome::Failed => SimulationStatus::Failed,
        };
        Simulation {
            status,
            deltas: sim
                .deltas
                .iter()
                .map(|d| self.amount(d.asset.clone(), d.negative, d.magnitude))
                .collect(),
            approvals: sim.approvals.iter().map(|a| self.approval(a)).collect(),
            gas_used: sim.gas_used,
            block_number: sim.block_number,
            expires_at: sim.expires_at,
        }
    }

    fn approval(&self, approval: &Approval) -> ApprovalChange {
        let bits = match approval.standard {
            ApprovalStandard::Permit2 => UNLIMITED_PERMIT2_BITS,
            _ => UNLIMITED_BITS,
        };
        ApprovalChange {
            standard: approval.standard,
            token: approval.token,
            spender: approval.spender,
            token_id: approval.token_id,
            amount: approval.amount.map(|amount| {
                self.amount(
                    Asset::Erc20 {
                        token: approval.token,
                    },
                    false,
                    amount,
                )
            }),
            unlimited: approval.amount.is_some_and(|a| a.bit_len() >= bits),
            granted: approval.granted,
        }
    }

    fn cautions_and_risk(&mut self) {
        for caution in &self.inputs.context.client_cautions {
            self.reasons.add(*caution);
        }
        for reason in self.inputs.risk {
            self.reasons.add(*reason);
        }
    }

    fn finish(mut self) -> (Summary, PolicyOutcome) {
        let sorted = self.reasons.sorted();
        for reason in &sorted {
            if !self.lines.iter().any(|l| l.reason == Some(*reason)) {
                self.lines.push(text::line(*reason));
            }
        }
        if self.reasons.generous_grant_to_unvouched_spender() {
            for line in &mut self.lines {
                if matches!(
                    line.reason,
                    Some(ReasonCode::UnlimitedApproval | ReasonCode::FarExpiry)
                ) {
                    line.severity = Severity::Red;
                }
            }
        }
        let outcome = match self.reasons.level() {
            Some(level) if level.blocks() => PolicyOutcome::Blocked { reasons: sorted },
            _ if self.verified_send && sorted.is_empty() => PolicyOutcome::Allowed,
            _ => PolicyOutcome::Caution {
                reasons: if sorted.is_empty() {
                    // Not reachable by a send that failed its checks, but an outcome that is
                    // not Allowed must always say why.
                    vec![ReasonCode::VerdictUnavailable]
                } else {
                    sorted
                },
            },
        };
        let summary = Summary {
            kind: self.kind,
            requester: self.inputs.context.requester.clone(),
            signer: self.inputs.request.signer(),
            from: self.inputs.from,
            chain_id: self.inputs.request.chain_id(),
            chain_name: self
                .chain
                .map_or_else(|| "Unknown network".to_owned(), |c| c.name.to_owned()),
            transaction: self.transaction,
            message: self.message,
            lines: self.lines,
            simulation: self.simulation,
        };
        (summary, outcome)
    }
}

/// What a transaction does, as far as the policy distinguishes.
enum Send {
    /// Empty calldata to an address.
    Native { value: U256 },
    /// Exactly `transfer(address,uint256)` on a token.
    Token {
        token: Address,
        recipient: Address,
        amount: U256,
    },
    /// Anything else, including contract creation.
    Contract,
}

impl Send {
    fn of(f: &TransactionFields) -> Self {
        let Some(to) = f.to else {
            return Self::Contract;
        };
        if f.data.is_empty() {
            return Self::Native { value: f.value };
        }
        let exact = f.data.len() == ERC20_TRANSFER_LEN && f.value.is_zero();
        match decode_calldata(&f.data) {
            Call::Transfer {
                to: recipient,
                amount,
            } if exact => Self::Token {
                token: to,
                recipient,
                amount,
            },
            _ => Self::Contract,
        }
    }
}

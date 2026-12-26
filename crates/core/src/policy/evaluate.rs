//! The signing policy: combines what the decoders found in the exact bytes, the one
//! simulation that counts, the findings of verified risk verdicts and the app's own cautions
//! into a summary and an outcome. Anything that is missing or cannot be checked makes the
//! outcome harder to sign, never easier.

use alloy_primitives::{Address, U256, keccak256};

use super::chain::{self, Chain};
use super::chips::{self, Basis};
use super::types::{
    Amount, ApprovalChange, ApprovalStandard, Asset, AssetInfo, DecodedCall, Delegation,
    DomainSummary, Grant, Intent, IntentResult, MAX_ASSETS, OperatorGrant, OrderItem, OrderSummary,
    PolicyOutcome, Pretext, ReasonCode, Requester, SignContext, SignError, SignRequest, Simulation,
    SimulationStatus, Summary, SummaryKind, SummaryLine, TokenTransfer, TransactionSummary,
    TypedDataSummary, VaultActionKind, VaultRef, VaultRole, VaultSummary,
};
use super::verdict::{Approval, CountedSimulation, Delta, Outcome, RiskRole, RiskVerdict};
use super::{format, revert, text};
use crate::approvals::permit2_nonce_of;
use crate::decode::{
    self, Call, DecodeContext, Refusal, Severity, TransactionFields, TypedData, decode_calldata,
};
use crate::input::display::sanitize;
use crate::reason::Level;
use crate::tokens;

/// How many distinct addresses the app asks the server about before a sheet can show. The app
/// reads this value, so a request that names more is blocked here instead of being shown with
/// the addresses past the limit never checked.
pub const MAX_RISK_SUBJECTS: usize = 12;
use crate::vault::{
    AdminIntent, AdminTicket, Installed, MAX_OWNED_VAULTS, MULTISEND_CALL_ONLY, Operation, SafeTx,
    VAULT_SLOTS, VaultConfig, VaultParams, guardian_topup_cap, replacement_guardian, setup_preview,
    setup_steps,
};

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
    /// The earlier of the system clock and the newest block timestamp: the clock a far expiry
    /// is measured from. `prepare` judges response expiry by the later one.
    pub now: u64,
    pub simulation: Option<&'a CountedSimulation>,
    pub risk: &'a [ReasonCode],
    /// Verdicts about single addresses that counted; see [`super::count_risk`].
    pub risk_verdicts: &'a [RiskVerdict],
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
        SignRequest::SafeTx { tx, ticket, .. } => builder.safe_tx(tx, ticket.as_ref())?,
        SignRequest::VaultCreate {
            params,
            nonce,
            max_fee_per_gas,
            max_priority_fee_per_gas,
            ..
        } => builder.vault_create(params, *nonce, *max_fee_per_gas, *max_priority_fee_per_gas)?,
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
        && context.vaults.len() <= VAULT_SLOTS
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

/// Grants that hand over more than one exact amount for a short time.
const GENEROUS_GRANTS: [ReasonCode; 3] = [
    ReasonCode::UnlimitedApproval,
    ReasonCode::FarExpiry,
    ReasonCode::ApprovalForAll,
];

/// What the risk engine says about the quality of a contract's own code. For the Delay of a
/// vault this install owns the core has pinned that code by hash, which is a stronger check
/// than any of these, so they are not shown for it.
const CONTRACT_QUALITY: [ReasonCode; 5] = [
    ReasonCode::UnverifiedContract,
    ReasonCode::EnvOpcodeOnValuePath,
    ReasonCode::HackFlagCaution,
    ReasonCode::UpgradeableContract,
    // The contract's age or source could not be read, which says nothing about a Delay whose
    // code was pinned when the vault was paired.
    ReasonCode::RiskIncomplete,
];

/// What the risk engine says about a spender it cannot vouch for.
const UNESTABLISHED_SPENDER: [ReasonCode; 3] = [
    ReasonCode::SpenderUnknown,
    ReasonCode::SpenderYoung,
    ReasonCode::UnverifiedContract,
];

/// Distinct reasons in the order they were found.
#[derive(Default)]
struct Reasons {
    found: Vec<ReasonCode>,
    /// Reasons that block in this request although the code alone is only a caution.
    blocked_by: Vec<ReasonCode>,
}

impl Reasons {
    fn add(&mut self, reason: ReasonCode) {
        if !self.found.contains(&reason) {
            self.found.push(reason);
        }
    }

    /// Adds a reason and makes it block, for a finding that is only a caution in general but
    /// not in the request at hand.
    fn block(&mut self, reason: ReasonCode) {
        self.add(reason);
        if !self.blocked_by.contains(&reason) {
            self.blocked_by.push(reason);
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
        if !self.blocked_by.is_empty() || self.generous_grant_to_unvouched_spender() {
            highest.max(Some(Level::Red))
        } else {
            highest
        }
    }

    /// The one rule that combines codes: an unlimited, long-lived or collection-wide grant
    /// is only a caution for a spender Vigil can vouch for. The server's risk engine applies
    /// the same rule, but only the codes cross the wire, so the level has to be rebuilt here.
    fn generous_grant_to_unvouched_spender(&self) -> bool {
        let has = |wanted: &[ReasonCode]| self.found.iter().any(|r| wanted.contains(r));
        has(&GENEROUS_GRANTS) && has(&UNESTABLISHED_SPENDER)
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
    /// Set for a plain native or exact ERC-20 send, or an exact revoke, whose result matched
    /// its simulation.
    verified_send: bool,
    /// Set for the guardian's exact cancel to its paired canceller.
    stop: bool,
    typed_data: Option<TypedDataSummary>,
    /// The grants as decoded, so the intent check compares integers and not display text.
    typed_grants: Vec<decode::TypedGrant>,
    /// Set for a wallet-built revoke, whose token and gas still have to look ordinary.
    revoke: Option<RevokeFacts>,
    intent_status: Option<IntentResult>,
    delegations: Vec<Delegation>,
    calls: Vec<DecodedCall>,
    /// Addresses the request gives a permission to, each of which needs a counted verdict.
    spenders: Vec<Address>,
    verifying_contract: Option<Address>,
    /// What the request does, as far as the intent check can tell, for transactions.
    transfer_to: Option<Address>,
    /// The recipient of a plain native send. The app asks about it as the transaction target,
    /// not as a recipient, so a missing recipient verdict is not a gap there.
    native_to: Option<Address>,
    /// Where tokens in the calldata, nested calls included, are sent.
    nested_recipients: Vec<Address>,
    swap_recipients: Vec<Address>,
    /// The NFT collections a bid or purchase pays for. A signature cannot be simulated, so the
    /// collection is all there is to check the payment against.
    bid_collections: Vec<Address>,
    vault: Option<VaultSummary>,
    /// The call queues an item in the Delay of a vault this install owns, so the contract it
    /// reaches is one the core pinned and not a stranger's.
    owned_queue_target: bool,
    operator_grant: Option<OperatorGrant>,
    /// A core-minted ticket covers this exact Safe transaction.
    ticketed: bool,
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
            stop: false,
            typed_data: None,
            typed_grants: Vec::new(),
            revoke: None,
            intent_status: None,
            delegations: Vec::new(),
            calls: Vec::new(),
            spenders: Vec::new(),
            verifying_contract: None,
            transfer_to: None,
            native_to: None,
            nested_recipients: Vec::new(),
            swap_recipients: Vec::new(),
            bid_collections: Vec::new(),
            vault: None,
            owned_queue_target: false,
            operator_grant: None,
            ticketed: false,
        }
    }

    /// An EIP-2612 permit is addressed to the token itself, so the only way to tell a real
    /// token from a made-up one is the token list the app holds.
    /// A Permit2 allowance permit only works for the nonce Permit2 holds. One signed for another
    /// nonce is either spent already or waiting for a later one, which is how a permit outlives
    /// the revoke that was meant to end it. A nonce that was not read is not assumed to match.
    fn check_permit2_nonces(&mut self, typed: &decode::TypedData) {
        if !matches!(
            typed.kind,
            decode::TypedDataKind::Permit2Single | decode::TypedDataKind::Permit2Batch
        ) {
            return;
        }
        let current = |grant: &decode::TypedGrant| {
            self.inputs
                .context
                .permit2_reads
                .iter()
                .find(|read| read.token == grant.token && read.spender == grant.spender)
                .and_then(|read| permit2_nonce_of(&read.result))
        };
        let all_current = typed
            .grants
            .iter()
            .all(|grant| grant.nonce.is_some() && grant.nonce == current(grant));
        if !all_current {
            self.reasons.add(ReasonCode::Permit2NonceUnverified);
        }
    }

    fn check_permit_token(&mut self, typed: &decode::TypedData) {
        if typed.kind != decode::TypedDataKind::Eip2612Permit {
            return;
        }
        let token = typed.domain.verifying_contract;
        if self.is_listed(token) {
            return;
        }
        self.reasons.add(if decode::imitates_known_contract(token) {
            ReasonCode::VerifyingContractLookalike
        } else {
            ReasonCode::UnknownVerifyingContract
        });
    }

    /// Takes a decoder's findings, or its refusal. A request that cannot be read at all is an
    /// error; any other refusal still gets a sheet that says why.
    fn absorb(&mut self, decoded: Result<decode::Summary, Refusal>) -> Result<(), SignError> {
        match decoded {
            Ok(summary) => {
                self.typed_data = summary
                    .typed_data
                    .as_ref()
                    .map(|typed| self.typed_summary(typed));
                self.verifying_contract = summary
                    .typed_data
                    .as_ref()
                    .map(|typed| typed.domain.verifying_contract);
                if let Some(typed) = &summary.typed_data {
                    self.typed_grants.clone_from(&typed.grants);
                    self.check_permit_token(typed);
                    self.check_permit2_nonces(typed);
                    let chain_id = self.inputs.request.chain_id();
                    self.bid_collections = typed
                        .order
                        .as_ref()
                        .map(|order| bid_collections(order, chain_id))
                        .unwrap_or_default();
                    // A site cannot ask to sign for this install's own vault; the vault screens
                    // build those requests themselves.
                    if self
                        .inputs
                        .context
                        .vaults
                        .iter()
                        .any(|vault| vault.safe == typed.domain.verifying_contract)
                    {
                        self.reasons.add(ReasonCode::VaultRequestExternal);
                    }
                }
                self.delegations.extend(summary.delegations);
                self.calls.extend(summary.calls);
                self.spenders.extend(summary.spenders);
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
        self.absorb(decode::decode_typed_data(&self.decode_ctx, json))
    }

    fn transaction(&mut self, tx: &[u8]) -> Result<(), SignError> {
        self.kind = SummaryKind::Transaction;
        let fields = decode::transaction_fields(tx);
        let stop = fields.as_ref().ok().and_then(|f| self.paired_stop(f));
        let mut decoded = decode::decode_transaction(&self.decode_ctx, tx);
        if stop.is_some()
            && let Ok(summary) = &mut decoded
        {
            // The decoder does not know the canceller; the policy has just recognised the call.
            summary
                .items
                .retain(|item| item.reason != Some(ReasonCode::UnknownCalldata));
        }
        self.absorb(decoded)?;
        let Ok(fields) = fields else {
            return Ok(());
        };
        self.owned_queue_target = self.owned_queue(&fields);
        let send = match stop {
            Some(nonce) => {
                self.info(format!(
                    "Stops the vault's waiting withdrawals up to number {nonce}: nothing leaves the vault"
                ));
                self.stop = true;
                Send::Stop
            }
            None => Send::of(&fields),
        };
        self.transaction = Some(self.transaction_summary(&fields, &send));
        match send {
            // The Delay of a vault this install owns only records what it is asked to queue, so
            // "this calls a contract" says nothing the vault line does not say better.
            Send::Contract if self.owned_queue_target => {}
            Send::Contract => {
                self.reasons.add(ReasonCode::ContractCall);
            }
            Send::Stop => {}
            Send::Revoke {
                standards,
                token,
                spender,
                ..
            } => {
                // Only the wallet's own revoke flow is trusted to mean what its bytes say.
                if self.inputs.context.requester != Requester::Wallet {
                    self.reasons.add(ReasonCode::ContractCall);
                }
                let erc20_form = standards == [ApprovalStandard::Erc20];
                if erc20_form
                    && self.is_listed(token)
                    && let Some(spender) = spender
                {
                    // A listed ERC-20 takes the call as the removal it looks like, so the
                    // spender is not being given anything.
                    self.spenders.retain(|s| *s != spender);
                }
                self.revoke = Some(RevokeFacts {
                    token: Some(token),
                    erc20_form,
                    gas_limit: fields.gas_limit,
                    permit2: standards == [ApprovalStandard::Permit2],
                });
            }
            Send::Invalidate { token } => {
                if self.inputs.context.requester != Requester::Wallet {
                    self.reasons.add(ReasonCode::ContractCall);
                }
                self.revoke = Some(RevokeFacts {
                    token,
                    erc20_form: false,
                    gas_limit: fields.gas_limit,
                    permit2: true,
                });
            }
            Send::Token { token, .. } if !self.is_listed(token) => {
                self.reasons.add(ReasonCode::UnknownTokenOutflow);
            }
            Send::Native { .. } | Send::Token { .. } => {}
        }
        self.native_to = match send {
            Send::Native { .. } => fields.to,
            _ => None,
        };
        self.transfer_to = match send {
            Send::Native { .. } => fields.to,
            Send::Token { recipient, .. } => Some(recipient),
            _ => None,
        };
        let call = decode_calldata(&fields.data);
        if let Some(to) = fields.to {
            self.operator_grant = chips::operator_grant(fields.chain_id, to, fields.value, &call);
        }
        collect_recipients(
            &call,
            fields.to,
            &mut self.nested_recipients,
            &mut self.swap_recipients,
        );
        self.vault_contact(&fields);
        self.guardian_top_up(&fields);
        self.fee_checks(&fields);
        self.apply_simulation(&send);
        Ok(())
    }

    /// A transaction this account sends to its own vault. A Safe owner's call there counts as
    /// its approval of whatever hash it names, and the Delay's only owner-sent calls are queueing
    /// and executing, so any other call is the first half of taking the vault over. A queued
    /// item runs later with the Safe's authority and is judged as if the Safe sent it now.
    /// Only a vault this install owns gets that treatment: to the phone that guards it, the
    /// vault is someone else's contract.
    fn vault_contact(&mut self, fields: &TransactionFields) {
        self.vault_on_another_chain(fields);
        let Some(to) = fields.to else { return };
        let Some(vault) = self.inputs.context.vaults.iter().find(|v| {
            v.role == VaultRole::Owner
                && v.chain_id == fields.chain_id
                && (v.safe == to || v.delay == to)
        }) else {
            // A Safe this phone has no pin for, for example one it has not paired again after a
            // restore, still treats this call as the owner's signature on whatever hash it names.
            if is_hash_approval(&fields.data) {
                self.reasons.add(ReasonCode::SafeAdminCall);
                self.info(format!(
                    "Approves a Safe transaction in advance at {to}: it counts as this account's signature"
                ));
            }
            return;
        };
        if vault.safe == to {
            // Value with no data reaches only the Safe's `receive`, which adds funds.
            if fields.data.is_empty() {
                return;
            }
            // Sending a transaction both phones already signed: the signatures were judged when
            // they were made, so only a plain call that pays no gas refund goes through here.
            if let Call::SafeExec {
                to: item_to,
                operation: 0,
                gas_price,
                gas_token,
                refund_receiver,
                ..
            } = decode_calldata(&fields.data)
                && item_to != vault.safe
                && item_to != vault.delay
                && gas_price.is_zero()
                && gas_token == Address::ZERO
                && refund_receiver == Address::ZERO
            {
                if self.inputs.context.requester != Requester::Wallet {
                    self.reasons.add(ReasonCode::VaultRequestExternal);
                }
                self.vault = Some(VaultSummary {
                    safe: vault.safe,
                    kind: VaultActionKind::Transfer,
                });
                return;
            }
            if let Some(installed) = sent_replacement(vault, &fields.data) {
                // The batch is what this core builds for this vault, so a guardian replacement is all
                // it does, and the guardian it installs is shown here because it is only the old
                // guardian's own screen that authenticated it. The Safe checks the signatures against
                // the transaction hash, which holds a nonce this call does not carry.
                if self.inputs.context.requester != Requester::Wallet {
                    self.reasons.add(ReasonCode::VaultRequestExternal);
                }
                self.info(format!(
                    "Replaces the vault's guardian with {}; its canceller will be {}",
                    installed.guardian, installed.canceller
                ));
                self.vault = Some(VaultSummary {
                    safe: vault.safe,
                    kind: VaultActionKind::ReplaceGuardian,
                });
                return;
            }
            self.reasons.add(ReasonCode::SafeAdminCall);
            self.info(format!(
                "Calls the vault's own Safe at {to} directly: only the vault screens may do that"
            ));
            return;
        }
        match decode_calldata(&fields.data) {
            Call::ModuleExec {
                to: item_to,
                operation,
                ..
            } => {
                if operation != 0 {
                    self.reasons.add(ReasonCode::SafeDelegatecall);
                }
                if item_to == vault.safe {
                    self.reasons.add(ReasonCode::SafeAdminCall);
                } else if item_to == vault.delay {
                    self.reasons.add(ReasonCode::DelayConfigChange);
                }
                if self.inputs.context.requester != Requester::Wallet {
                    self.reasons.add(ReasonCode::VaultRequestExternal);
                }
                self.vault = Some(VaultSummary {
                    safe: vault.safe,
                    kind: VaultActionKind::Queue,
                });
            }
            Call::Unknown {
                selector: Some(selector),
                ..
            } if delay_open_calls().contains(&selector) => {}
            _ => self.reasons.add(ReasonCode::DelayConfigChange),
        }
    }

    /// Plain funds to the guardian address of a vault this install guards. Up to the cap they
    /// are named as gas for stopping withdrawals; more than that is more than a guardian
    /// account needs, and what lands there can only leave again as fees or a sweep.
    fn guardian_top_up(&mut self, fields: &TransactionFields) {
        let Some(to) = fields.to else { return };
        if fields.value.is_zero() || !fields.data.is_empty() {
            return;
        }
        let guarded = self.inputs.context.vaults.iter().any(|v| {
            v.role == VaultRole::Guardian && v.chain_id == fields.chain_id && v.guardian == to
        });
        if !guarded {
            return;
        }
        match guardian_topup_cap(fields.chain_id, fields.max_fee_per_gas) {
            Some(cap) if fields.value <= cap => {
                self.info("Your guardian account for this vault".to_owned());
            }
            _ => self.reasons.add(ReasonCode::GuardianTopupOverCap),
        }
    }

    /// A vault exists only on the chain it was created on. Funds sent to its address on another
    /// chain land where no Safe stands and cannot be moved until one is deployed there.
    fn vault_on_another_chain(&mut self, fields: &TransactionFields) {
        let targets = fields
            .to
            .into_iter()
            .chain(self.transfer_to)
            .chain(self.nested_recipients.iter().copied());
        let mut wrong = false;
        for target in targets {
            wrong |=
                self.inputs.context.vaults.iter().any(|v| {
                    v.chain_id != fields.chain_id && (v.safe == target || v.delay == target)
                });
        }
        if wrong {
            self.reasons.add(ReasonCode::VaultWrongChain);
        }
    }

    fn info(&mut self, text: String) {
        self.lines.push(SummaryLine {
            severity: Severity::Info,
            reason: None,
            text,
        });
    }

    /// The one transaction that creates a vault. The core built every byte of it, so no
    /// simulation is asked for and a clean plan from the owner's own key is allowed.
    fn vault_create(
        &mut self,
        params: &VaultParams,
        nonce: u64,
        max_fee_per_gas: U256,
        max_priority_fee_per_gas: U256,
    ) -> Result<(), SignError> {
        // The book refuses a fifth owned vault per persona before a plan exists; this is the
        // same limit for the signing account, since guarded vaults now share the list.
        let owned = self
            .inputs
            .context
            .vaults
            .iter()
            .filter(|vault| vault.role == VaultRole::Owner && vault.owner == self.inputs.from)
            .count();
        if owned >= MAX_OWNED_VAULTS {
            return Err(invalid_context());
        }
        let (plan, raw) = setup_preview(params, nonce, max_fee_per_gas, max_priority_fee_per_gas)
            .map_err(|_| invalid_context())?;
        // The vault's owner is the key that signs; anyone else's plan is not this phone's to sign.
        if plan.config.owner != self.inputs.from {
            return Err(invalid_context());
        }
        let fields = decode::transaction_fields(&raw).map_err(|_| invalid_context())?;
        let c = &plan.config;
        let hours = c.cooldown_secs / 3600;
        self.info(format!(
            "Creates a vault: a Safe wallet at {} owned by your account {} and your guardian {}",
            c.safe, c.owner, c.guardian
        ));
        self.info(format!(
            "Withdrawals from the vault wait {hours} hours and can be cancelled from the guardian phone"
        ));
        self.info(format!(
            "Sends {} to the guardian {} to pay for cancelling",
            decode::native_amount(c.chain_id, plan.gas_reserve),
            c.guardian
        ));
        let steps = setup_steps(&plan, &params.salt, &[0; 65]).map_err(|_| invalid_context())?;
        self.calls = steps
            .iter()
            .zip([
                "createProxyWithNonce",
                "deployModule",
                "deployCanceller",
                "execTransaction",
                "fundGuardian",
            ])
            .map(|(step, name)| DecodedCall {
                depth: 0,
                to: Some(step.to),
                selector: step
                    .data
                    .get(..4)
                    .and_then(|s| s.try_into().ok())
                    .unwrap_or_default(),
                name: Some(name),
                args: Vec::new(),
            })
            .collect();
        self.transaction = Some(self.transaction_summary(&fields, &Send::Contract));
        // The batch deploys and wires contracts; clean answers for its targets do not make that
        // something the check can vouch for, so it takes the contract-call hold.
        self.reasons.add(ReasonCode::ContractCall);
        self.info(format!(
            "Network fee: at most {} (gas limit {} at up to {} per gas); transaction number {}",
            decode::native_amount(
                c.chain_id,
                fields
                    .max_fee_per_gas
                    .saturating_mul(U256::from(fields.gas_limit))
            ),
            fields.gas_limit,
            decode::gwei(fields.max_fee_per_gas),
            fields.nonce
        ));
        self.fee_checks(&fields);
        self.verified_send = true;
        self.vault = Some(VaultSummary {
            safe: c.safe,
            kind: VaultActionKind::Create,
        });
        Ok(())
    }

    /// A Safe transaction of a vault. Delegate calls run foreign code as the Safe, so only the
    /// pinned batch contract is allowed one; calls the Safe makes to itself change who controls
    /// it, so they need a ticket the core minted for exactly these bytes.
    fn safe_tx(&mut self, tx: &SafeTx, ticket: Option<&AdminTicket>) -> Result<(), SignError> {
        self.kind = SummaryKind::Transaction;
        // Without the pin the core cannot tell a takeover of the Delay from a transfer, so a Safe
        // this phone does not hold is refused instead of being graded.
        if self.vault_of(tx.chain_id, tx.safe).is_none() {
            self.reasons.add(ReasonCode::SafeNotPaired);
        }
        // The ticket comes from a configuration the app supplied, so it only counts for a vault
        // this install holds and for the guardian that vault records. Either owner may sign it:
        // the guardian being replaced approves its own removal, which is why it is asked.
        self.ticketed = ticket.is_some_and(|t| {
            t.authorises(tx)
                && self
                    .vault_of(tx.chain_id, tx.safe)
                    .is_some_and(|vault| match t.intent() {
                        AdminIntent::ReplaceGuardian { old, .. } => old == vault.guardian,
                    })
        });
        self.info(format!(
            "Safe transaction number {} of the vault at {}",
            tx.nonce, tx.safe
        ));
        let batch = tx.operation == Operation::DelegateCall && tx.to == MULTISEND_CALL_ONLY;
        if tx.operation == Operation::DelegateCall && !batch {
            self.reasons.add(ReasonCode::SafeDelegatecall);
            self.info(format!(
                "Runs the code at {} with the full authority of the vault",
                tx.to
            ));
        } else {
            let mut summary = decode::decode_call(&self.decode_ctx, tx.to, tx.value, &tx.data);
            if self.ticketed {
                // The ticket covers these exact bytes, built by this core. The factory that deploys
                // the new canceller takes no selector, so the decoder cannot name that step.
                summary
                    .items
                    .retain(|item| item.reason != Some(ReasonCode::UnknownCalldata));
            }
            self.absorb(Ok(summary))?;
            self.check_vault_calls(tx, batch);
        }
        self.vault = Some(VaultSummary {
            safe: tx.safe,
            kind: if self.ticketed {
                VaultActionKind::ReplaceGuardian
            } else if self.reasons.found.contains(&ReasonCode::DelayBypass) {
                VaultActionKind::Transfer
            } else {
                VaultActionKind::Other
            },
        });
        Ok(())
    }

    /// The vault of this phone that has `safe` on `chain_id`, if any.
    fn vault_of(&self, chain_id: u64, safe: Address) -> Option<&'a VaultRef> {
        self.inputs
            .context
            .vaults
            .iter()
            .find(|v| v.chain_id == chain_id && v.safe == safe)
    }

    /// The calls a Safe transaction makes: any to the Safe itself that the decoder does not
    /// know as an admin call is one anyway, any to its Delay except moving the queue hands the
    /// lock to someone else, and anything that sends value or data elsewhere moves funds
    /// without the Delay.
    fn check_vault_calls(&mut self, tx: &SafeTx, batch: bool) {
        let delay = self.vault_of(tx.chain_id, tx.safe).map(|v| v.delay);
        let calls: Vec<(Address, U256, Call)> = match decode_calldata(&tx.data) {
            // The batch contract reads a zero address as itself, which under a delegate call
            // is the Safe.
            Call::MultiSend { txs } if batch => txs
                .into_iter()
                .map(|t| (if t.to.is_zero() { tx.safe } else { t.to }, t.value, t.call))
                .collect(),
            call => vec![(tx.to, tx.value, call)],
        };
        let mut moves = false;
        for (to, value, call) in &calls {
            if *to == tx.safe {
                if !matches!(call, Call::SafeAdmin { .. }) {
                    self.reasons.add(ReasonCode::SafeAdminCall);
                }
            } else if Some(*to) == delay && !matches!(call, Call::DelaySetTxNonce { .. }) {
                self.reasons.add(ReasonCode::DelayConfigChange);
            } else if !value.is_zero()
                || !matches!(call, Call::Unknown { data, selector: None } if data.is_empty())
            {
                moves = true;
            }
        }
        if moves && !self.ticketed {
            self.reasons.add(ReasonCode::DelayBypass);
        }
    }

    /// The queue nonce a wallet-built stop names, when the transaction is exactly the recorded
    /// guardian's `cancel` to the canceller of a vault this phone is paired for. The canceller's
    /// code was checked at pairing and the app read the Delay before building the call, so the
    /// canceller needs no risk verdict.
    fn paired_stop(&self, fields: &TransactionFields) -> Option<U256> {
        const CANCEL_CALL_LEN: usize = 4 + 32;
        let to = fields.to?;
        let guards = self.inputs.context.vaults.iter().any(|vault| {
            vault.role == VaultRole::Guardian
                && vault.chain_id == fields.chain_id
                && vault.canceller == to
                && vault.guardian == self.inputs.from
        });
        let exact = self.inputs.context.requester == Requester::Wallet
            && fields.value == U256::ZERO
            && !fields.has_authorizations
            && fields.data.len() == CANCEL_CALL_LEN
            && fields.data.get(..4) == keccak256("cancel(uint256)").get(..4);
        if !(guards && exact) {
            return None;
        }
        fields.data.get(4..).map(U256::from_be_slice)
    }

    /// The wallet's own queueing of an item in the Delay of a vault this install owns: the
    /// exact shape `vault_contact` accepts without a reason. It rests on the sealed vault
    /// list in the context and on the bytes, never on anything the requester says.
    fn owned_queue(&self, fields: &TransactionFields) -> bool {
        let Some(to) = fields.to else { return false };
        self.inputs.context.requester == Requester::Wallet
            && fields.value.is_zero()
            && !fields.has_authorizations
            && self.inputs.context.vaults.iter().any(|v| {
                v.role == VaultRole::Owner
                    && v.chain_id == fields.chain_id
                    && v.delay == to
                    && matches!(
                        decode_calldata(&fields.data),
                        Call::ModuleExec { to: item_to, operation: 0, .. }
                            if item_to != v.safe && item_to != v.delay
                    )
            })
    }

    fn creates_vault(&self) -> bool {
        self.vault
            .as_ref()
            .is_some_and(|vault| vault.kind == VaultActionKind::Create)
    }

    /// Only the list compiled into the core can vouch for a token.
    fn is_listed(&self, token: Address) -> bool {
        tokens::lookup(self.inputs.request.chain_id(), token).is_some()
    }

    fn asset_info(&self, token: Address) -> Option<&'a AssetInfo> {
        self.inputs.context.assets.iter().find(|a| a.token == token)
    }

    fn native_symbol(&self) -> Option<&'static str> {
        self.chain.map(|c| c.native_symbol)
    }

    fn amount(&self, asset: Asset, negative: bool, magnitude: U256) -> Amount {
        let (display, metadata_verified) = match &asset {
            Asset::Native => (
                self.native_symbol().and_then(|symbol| {
                    format::signed_units(negative, magnitude, NATIVE_DECIMALS, symbol)
                }),
                true,
            ),
            Asset::Erc20 { token } => {
                match tokens::lookup(self.inputs.request.chain_id(), *token) {
                    Some(listed) => (
                        format::signed_units(negative, magnitude, listed.decimals, &listed.symbol),
                        true,
                    ),
                    None => (self.app_described(*token, negative, magnitude), false),
                }
            }
            Asset::Erc721 { .. } | Asset::Erc1155 { .. } => (None, false),
        };
        let sign = if negative { "-" } else { "" };
        Amount {
            asset,
            raw: format!("{sign}{magnitude}"),
            display,
            metadata_verified,
        }
    }

    /// An amount of a token the core's list does not have, in the words the app gave it.
    fn app_described(&self, token: Address, negative: bool, magnitude: U256) -> Option<String> {
        let info = self.asset_info(token)?;
        let symbol = sanitize(&info.symbol, MAX_SYMBOL_CHARS);
        // A symbol with hidden characters could pass for another token's.
        if symbol.flags.is_suspicious() || symbol.text.is_empty() {
            return None;
        }
        format::signed_units(negative, magnitude, info.decimals, &symbol.text)
    }

    fn transaction_summary(&self, f: &TransactionFields, send: &Send) -> TransactionSummary {
        let fee_cap = f.max_fee_per_gas.saturating_mul(U256::from(f.gas_limit));
        TransactionSummary {
            to: f.to,
            to_name: f
                .to
                .filter(|_| !f.data.is_empty())
                .and_then(|to| {
                    self.vault_contract_name(f.chain_id, to, send)
                        .or_else(|| decode::contract_name(f.chain_id, to))
                })
                .map(str::to_owned),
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

    /// The vault list comes from the phone's sealed book, so these addresses come from the
    /// core's own plan, never from the request. Each end is told only about the contracts it
    /// calls itself: the owner account about its Safe and delay module, the guardian about
    /// its stop contract only for the exact stop it signs, so a lookalike call from a dapp is
    /// not dressed up as one.
    fn vault_contract_name(&self, chain_id: u64, to: Address, send: &Send) -> Option<&'static str> {
        self.inputs
            .context
            .vaults
            .iter()
            .filter(|vault| vault.chain_id == chain_id)
            .find_map(|vault| match vault.role {
                VaultRole::Owner if vault.owner != self.inputs.from => None,
                VaultRole::Owner if vault.delay == to => Some("Your vault's delay module"),
                VaultRole::Owner if vault.safe == to => Some("Your vault's Safe"),
                VaultRole::Guardian if vault.canceller == to && matches!(send, Send::Stop) => {
                    Some("Stop contract of a vault you guard")
                }
                _ => None,
            })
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
            // A stop is recognised byte for byte, so calling it unchecked in general would
            // overstate what is unknown: only the dry run is missing.
            if matches!(send, Send::Stop) {
                self.lines.push(SummaryLine {
                    severity: Severity::Caution,
                    reason: Some(ReasonCode::VerdictUnavailable),
                    text: "This stop was not simulated: if it fails, you still pay the network fee"
                        .to_owned(),
                });
            }
            return;
        };
        match &sim.outcome {
            Outcome::Failed => self.reasons.add(ReasonCode::SimulationFailed),
            Outcome::Reverted(_) => self.reasons.add(ReasonCode::SimulationReverted),
            Outcome::Success => {
                if let Send::Revoke {
                    standards,
                    token,
                    spender,
                    token_id,
                } = *send
                {
                    let removed_only_this = sim.deltas.is_empty()
                        && matches!(sim.approvals.as_slice(), [a]
                            if !a.granted
                                && standards.contains(&a.standard)
                                && a.token == token
                                && spender.is_none_or(|s| a.spender == s)
                                && token_id.is_none_or(|id| a.token_id == Some(id)));
                    if removed_only_this {
                        self.verified_send = true;
                    } else {
                        // A call that looks like a removal but does anything else is the
                        // shape of a disguised drain, not a risky choice for the user.
                        self.reasons.block(ReasonCode::DeltaMismatch);
                    }
                } else if matches!(*send, Send::Invalidate { .. } | Send::Stop)
                    // Queueing into the Delay of a vault this install owns only records the
                    // item; the money moves after the wait, which the guardian can stop.
                    || (matches!(*send, Send::Contract) && self.owned_queue_target)
                {
                    if sim.deltas.is_empty() && sim.approvals.is_empty() {
                        self.verified_send = true;
                    } else {
                        // A cancellation or a queueing that moves or grants anything is not one.
                        self.reasons.block(ReasonCode::DeltaMismatch);
                    }
                } else if let Some(expected) = self.expected_delta(send) {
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
            Send::Contract | Send::Revoke { .. } | Send::Invalidate { .. } | Send::Stop => None,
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
            unlimited: approval.amount.is_some_and(decode::is_unlimited),
            granted: approval.granted,
        }
    }

    fn cautions_and_risk(&mut self) {
        for caution in &self.inputs.context.client_cautions {
            self.reasons.add(*caution);
        }
        // What the server says about a stop's `to` is about the canceller, whose address the core
        // derived from code it pins; the simulation's changes are still checked.
        if !self.stop {
            for reason in self.inputs.risk {
                if !(self.owned_queue_target && CONTRACT_QUALITY.contains(reason)) {
                    self.reasons.add(*reason);
                }
            }
        }
        self.address_risk();
        self.compare_intent();
    }

    /// Every address given a permission needs a risk verdict that counted; without one it is
    /// treated as unknown. A verdict only adds reasons, so a missing one is the worse case.
    fn address_risk(&mut self) {
        let verdicts = self.inputs.risk_verdicts;
        let found = |address: Address, role: RiskRole| {
            verdicts
                .iter()
                .find(|v| v.address == address && v.role == role)
        };
        let mut seen: Vec<Address> = Vec::new();
        for spender in self.spenders.clone() {
            if seen.contains(&spender) {
                continue;
            }
            seen.push(spender);
            // A permit is a signature, not a transaction: nothing can be simulated first,
            // so the spender has to be established before it is signed.
            let signed_grant = self.typed_grants.iter().any(|g| g.spender == spender);
            let raise = |reasons: &mut Reasons, reason: ReasonCode| {
                if signed_grant && UNESTABLISHED_SPENDER.contains(&reason) {
                    reasons.block(reason);
                } else {
                    reasons.add(reason);
                }
            };
            match found(spender, RiskRole::Spender) {
                Some(verdict) => {
                    for reason in &verdict.reasons {
                        raise(&mut self.reasons, *reason);
                    }
                }
                None => raise(&mut self.reasons, ReasonCode::SpenderUnknown),
            }
        }
        self.check_revoke(&found);
        let target = self
            .verifying_contract
            .or_else(|| self.transaction.as_ref().and_then(|t| t.to));
        match target.and_then(|t| found(t, RiskRole::Target)) {
            // A canceller is never published for verification: its code was pinned when the
            // vault was paired, which is a stronger check than any verdict about it.
            Some(_) if self.stop => {}
            Some(verdict) => {
                for reason in &verdict.reasons {
                    if !(self.owned_queue_target && CONTRACT_QUALITY.contains(reason)) {
                        self.reasons.add(*reason);
                    }
                }
            }
            // The contract that receives a signature or a call is the one that acts on it, and the
            // recipient exemption of a plain native send rests on this check having happened.
            // A vault creation is built by the core from the owner's own plan and names only
            // contracts the core pins, so there is no verdict to ask for. Nor is there for a
            // stop, whose canceller was checked when the vault was paired.
            None if target.is_some()
                && !self.creates_vault()
                && !self.stop
                && !self.owned_queue_target =>
            {
                self.reasons.add(ReasonCode::RiskIncomplete);
            }
            None => {}
        }
        // A recipient with no verdict that counted was never checked, which is not the same as
        // clean: the app chooses which verdicts reach the core, so a missing one must not read
        // as a pass. Paying yourself needs no check.
        let mut counted: Vec<Address> = Vec::new();
        for recipient in (self.transfer_to.iter())
            .chain(&self.nested_recipients)
            .chain(&self.swap_recipients)
        {
            if counted.contains(recipient) {
                continue;
            }
            counted.push(*recipient);
            if let Some(verdict) = found(*recipient, RiskRole::Recipient) {
                for reason in &verdict.reasons {
                    self.reasons.add(*reason);
                }
            } else if Some(*recipient) != self.native_to && self.needs_check(*recipient) {
                self.reasons.add(ReasonCode::RiskIncomplete);
            }
        }
        // Nothing of a bid is simulated and the signature stays fillable, so what the payment
        // buys has to be established first, like the spender of a permit. A collection that is
        // new, unverified or unknown is a payment for nothing.
        for collection in self.bid_collections.clone() {
            match found(collection, RiskRole::Target) {
                Some(verdict) => {
                    for reason in &verdict.reasons {
                        self.reasons.block(*reason);
                    }
                }
                None => self.reasons.block(ReasonCode::RiskIncomplete),
            }
        }
        self.limit_parties(target);
    }

    /// The app asks about at most [`MAX_RISK_SUBJECTS`] addresses. Every address counted here is
    /// one the app would ask about, whether or not the core also exempts it, so a request over
    /// the limit could have an address in it that was never asked about.
    fn limit_parties(&mut self, target: Option<Address>) {
        let mut parties: Vec<Address> = Vec::new();
        for address in (self.spenders.iter())
            .chain(&self.transfer_to)
            .chain(&self.nested_recipients)
            .chain(&self.swap_recipients)
            .chain(&self.bid_collections)
            .chain(&target)
        {
            if !parties.contains(address) {
                parties.push(*address);
            }
        }
        if parties.len() > MAX_RISK_SUBJECTS {
            self.reasons.block(ReasonCode::TooManyParties);
        }
    }

    /// Whether paying `recipient` is something a verdict should vouch for. The router's marker
    /// for "the caller" means that only where a swap sends its output; anywhere else it is an
    /// address like any other.
    fn needs_check(&self, recipient: Address) -> bool {
        let paid_outside_a_swap =
            self.transfer_to == Some(recipient) || self.nested_recipients.contains(&recipient);
        recipient != self.inputs.from
            && (recipient != decode::ROUTER_MSG_SENDER || paid_outside_a_swap)
    }

    /// A revoke is allowed on its own only when it looks like what the wallet builds: cheap,
    /// and on a token the core has reason to know. `approve(x, 0)` is a removal only on an
    /// ERC-20, so it needs the token list; other forms may instead rest on a clean verdict
    /// about the contract, since NFT collections are not in a token list.
    fn check_revoke<'v>(&mut self, found: &impl Fn(Address, RiskRole) -> Option<&'v RiskVerdict>) {
        let Some(revoke) = self.revoke.take() else {
            return;
        };
        let ceiling = if revoke.permit2 {
            PERMIT2_REVOKE_GAS_CEILING
        } else {
            REVOKE_GAS_CEILING
        };
        let known = revoke.token.is_none_or(|token| {
            self.is_listed(token)
                || (!revoke.erc20_form
                    && found(token, RiskRole::Target).is_some_and(|v| v.reasons.is_empty()))
        });
        if revoke.gas_limit > ceiling || !known {
            self.reasons.add(ReasonCode::ContractCall);
        }
    }

    /// Compares what the user said they meant with what the request does. Nothing to compare
    /// against, such as a missing simulation, is left to `verdict_unavailable`.
    fn compare_intent(&mut self) {
        let Some(intent) = self.inputs.context.intent.clone() else {
            return;
        };
        let basis = (intent == Intent::Derived)
            .then(|| {
                chips::derive(
                    self.inputs.request,
                    self.inputs.from,
                    self.inputs.now,
                    &self.inputs.context.vaults,
                )
            })
            .flatten()
            .map(|derived| derived.basis);
        let difference = match &intent {
            Intent::NotSure => {
                self.reasons.add(ReasonCode::IntentUnsure);
                self.intent_status = Some(IntentResult::Unsure);
                return;
            }
            Intent::SignIn => self.sign_in_difference(),
            Intent::Approve { asset, amount } => self.approve_difference(asset, *amount),
            Intent::Send {
                asset,
                recipient,
                amount,
            } => self.send_difference(asset, *recipient, *amount),
            Intent::Swap {
                sell,
                sell_amount,
                buy,
                buy_min,
            } => self.swap_difference(sell, *sell_amount, buy, *buy_min),
            Intent::Derived => self.derived_difference(basis.as_ref()),
            Intent::Decoy(pretext) => Some(decoy_difference(*pretext)),
        };
        let needs_simulation = match &intent {
            Intent::SignIn | Intent::NotSure | Intent::Decoy(_) => false,
            Intent::Approve { .. } => self.kind != SummaryKind::TypedData,
            Intent::Send { .. } | Intent::Swap { .. } => true,
            Intent::Derived => match basis {
                Some(Basis::Other { .. }) => false,
                Some(Basis::Approve { .. }) => self.kind != SummaryKind::TypedData,
                _ => true,
            },
        };
        self.intent_status = Some(if difference.is_some() {
            IntentResult::Mismatch
        } else if needs_simulation && self.counted_success().is_none() {
            IntentResult::NotCompared
        } else if matches!(basis, Some(Basis::Other { .. })) {
            IntentResult::Described
        } else if intent == Intent::Derived {
            IntentResult::Acknowledged
        } else {
            IntentResult::Matched
        });
        if let Some(text) = difference {
            self.reasons.add(ReasonCode::IntentMismatch);
            self.lines.push(SummaryLine {
                severity: Severity::Red,
                reason: Some(ReasonCode::IntentMismatch),
                text: text.to_owned(),
            });
        }
    }

    /// What the request does against what the simulation found, for the option the core derived.
    /// A request the core cannot derive an option from has no such option, so it never matches.
    fn derived_difference(&self, basis: Option<&Basis>) -> Option<&'static str> {
        const MISMATCH: &str = "This does something other than what the request says it does";
        let Some(basis) = basis else {
            return Some(MISMATCH);
        };
        match basis {
            Basis::Send {
                asset,
                recipient,
                amount,
            } => self.send_difference(asset, *recipient, *amount),
            Basis::Swap {
                sell,
                sell_amount,
                buy,
                buy_min,
            } => self.swap_difference(sell, *sell_amount, buy, Some(*buy_min)),
            Basis::Approve {
                token,
                spender,
                amount,
            } => self
                .approve_difference(&Asset::Erc20 { token: *token }, Some(*amount))
                .or_else(|| {
                    // The asset and limit agree; the spender has to as well.
                    let to_other = match self.counted_success() {
                        Some(sim) if self.kind == SummaryKind::Transaction => sim
                            .approvals
                            .iter()
                            .any(|change| change.spender != *spender),
                        _ => self
                            .typed_grants
                            .iter()
                            .any(|grant| grant.spender != *spender),
                    };
                    to_other.then_some(MISMATCH)
                }),
            Basis::Other { .. } => None,
            Basis::OperatorGrant { token, operator } => {
                let sim = self.counted_success()?;
                let [change] = sim.approvals.as_slice() else {
                    return Some(MISMATCH);
                };
                let whole_collection = matches!(
                    change.standard,
                    ApprovalStandard::Erc721All | ApprovalStandard::Erc1155All
                );
                let outflow = sim.deltas.iter().any(|d| d.negative);
                (outflow
                    || !change.granted
                    || !whole_collection
                    || change.token != *token
                    || change.spender != *operator)
                    .then_some(MISMATCH)
            }
        }
    }

    fn sign_in_difference(&self) -> Option<&'static str> {
        match self.kind {
            SummaryKind::PersonalMessage => None,
            SummaryKind::TypedData
                if self
                    .typed_data
                    .as_ref()
                    .is_some_and(|t| t.grants.is_empty() && t.order.is_none()) =>
            {
                None
            }
            _ => Some("You said you were signing in, but this grants or moves something"),
        }
    }

    fn approve_difference(&self, asset: &Asset, limit: Option<U256>) -> Option<&'static str> {
        const MISMATCH: &str = "You said you were approving a token, but this does something else";
        if self.kind == SummaryKind::TypedData {
            let Some(typed) = &self.typed_data else {
                return Some(MISMATCH);
            };
            let [grant] = self.typed_grants.as_slice() else {
                return Some(MISMATCH);
            };
            let within = limit.is_none_or(|max| grant.amount <= max);
            return (typed.order.is_some()
                || *asset != (Asset::Erc20 { token: grant.token })
                || !within)
                .then_some(MISMATCH);
        }
        let sim = self.counted_success()?;
        let outflow = sim.deltas.iter().any(|d| d.negative);
        let [change] = sim.approvals.as_slice() else {
            return Some(MISMATCH);
        };
        // The same contract is not enough: a grant over the whole collection is not the one
        // item the user named, and an NFT approval is not a token allowance.
        let same_asset = match asset {
            Asset::Erc20 { token } => {
                change.token == *token
                    && matches!(
                        change.standard,
                        ApprovalStandard::Erc20 | ApprovalStandard::Permit2
                    )
            }
            Asset::Erc721 { token, token_id } => {
                change.token == *token
                    && change.standard == ApprovalStandard::Erc721
                    && change.token_id == Some(*token_id)
            }
            // ERC-1155 has no approval for a single id, only for the whole contract.
            Asset::Erc1155 { token, .. } => {
                change.token == *token && change.standard == ApprovalStandard::Erc1155All
            }
            Asset::Native => false,
        };
        let within = match (limit, change.amount) {
            (Some(max), Some(amount)) => amount <= max,
            (Some(_), None) => false,
            (None, _) => true,
        };
        (outflow || !change.granted || !same_asset || !within).then_some(MISMATCH)
    }

    fn send_difference(
        &self,
        asset: &Asset,
        recipient: Address,
        amount: U256,
    ) -> Option<&'static str> {
        const MISMATCH: &str = "You said you were sending, but this does something else";
        if self.kind != SummaryKind::Transaction {
            return Some(MISMATCH);
        }
        let sim = self.counted_success()?;
        let outflows: Vec<&Delta> = sim.deltas.iter().filter(|d| d.negative).collect();
        let exact =
            matches!(outflows.as_slice(), [d] if d.asset == *asset && d.magnitude == amount);
        (!exact || !sim.approvals.is_empty() || self.transfer_to != Some(recipient))
            .then_some(MISMATCH)
    }

    fn swap_difference(
        &self,
        sell: &Asset,
        sell_amount: U256,
        buy: &Asset,
        buy_min: Option<U256>,
    ) -> Option<&'static str> {
        const MISMATCH: &str = "You said you were swapping, but this does something else";
        if self.kind != SummaryKind::Transaction {
            return Some(MISMATCH);
        }
        let sim = self.counted_success()?;
        let outflows_ok = sim
            .deltas
            .iter()
            .filter(|d| d.negative)
            .all(|d| d.asset == *sell && d.magnitude <= sell_amount);
        let inflows: Vec<&Delta> = sim.deltas.iter().filter(|d| !d.negative).collect();
        let received = inflows
            .iter()
            .fold(U256::ZERO, |total, d| total.saturating_add(d.magnitude));
        let inflows_ok = !inflows.is_empty()
            && inflows.iter().all(|d| d.asset == *buy)
            && buy_min.is_none_or(|min| received >= min);
        let to_signer = self.swap_recipients.iter().all(|r| *r == self.inputs.from);
        (!(outflows_ok && inflows_ok && to_signer && sim.approvals.is_empty())).then_some(MISMATCH)
    }

    /// The counted simulation, only when it ran to the end.
    fn counted_success(&self) -> Option<&'a CountedSimulation> {
        self.inputs
            .simulation
            .filter(|sim| matches!(sim.outcome, Outcome::Success))
    }

    fn typed_summary(&self, typed: &TypedData) -> TypedDataSummary {
        let amount = |asset: Asset, raw: U256| self.amount(asset, false, raw);
        let item = |i: &decode::TypedOrderItem| OrderItem {
            asset: i.asset.clone(),
            amount: i.amount.map(|a| amount(i.asset.clone(), a)),
            any_of_collection: i.any_of_collection,
            recipient: i.recipient,
        };
        TypedDataSummary {
            kind: typed.kind,
            primary_type: typed.primary_type.clone(),
            domain: DomainSummary {
                name: typed.domain.name.clone(),
                version: typed.domain.version.clone(),
                chain_id: typed.domain.chain_id.to_string(),
                verifying_contract: typed.domain.verifying_contract.to_string(),
                verifying_contract_label: typed.domain.label.map(str::to_owned),
            },
            grants: typed
                .grants
                .iter()
                .map(|g| Grant {
                    token: g.token,
                    spender: g.spender,
                    amount: amount(Asset::Erc20 { token: g.token }, g.amount),
                    unlimited: g.unlimited,
                    expires_at: g.expires_at,
                    single_use: g.single_use,
                })
                .collect(),
            order: typed.order.as_ref().map(|o| OrderSummary {
                gives: o.gives.iter().map(item).collect(),
                gets: o.gets.iter().map(item).collect(),
                others_get: o.others_get.iter().map(item).collect(),
                expires_at: o.expires_at,
                zone: o.zone,
            }),
            fields: typed.fields.clone(),
        }
    }

    /// A core-built admin change is the one thing that unlocks a red outcome, and only when
    /// every reason is an admin one: a refusal or any other red finding stays blocked.
    fn guardable(&self, reasons: &[ReasonCode]) -> bool {
        self.ticketed
            && reasons.iter().all(|r| {
                matches!(r.level(), Level::Caution)
                    || matches!(r, ReasonCode::SafeAdminCall | ReasonCode::DelayConfigChange)
            })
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
                if line.reason.is_some_and(|r| GENEROUS_GRANTS.contains(&r)) {
                    line.severity = Severity::Red;
                }
            }
        }
        for line in &mut self.lines {
            if line
                .reason
                .is_some_and(|r| self.reasons.blocked_by.contains(&r))
            {
                line.severity = Severity::Red;
            }
        }
        let outcome = match self.reasons.level() {
            Some(level) if level.blocks() && self.guardable(&sorted) => {
                PolicyOutcome::Guarded { reasons: sorted }
            }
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
            typed_data: self.typed_data,
            delegations: self.delegations,
            calls: self.calls,
            intent: self.inputs.context.intent.clone(),
            intent_status: self.intent_status,
            vault: self.vault,
            operator_grant: self.operator_grant,
        };
        (summary, outcome)
    }
}

/// What the sheet says when the user picked a pretext the request is not.
fn decoy_difference(pretext: Pretext) -> &'static str {
    match pretext {
        Pretext::Claim => {
            "You said you were claiming an airdrop or minting, but this does something else"
        }
        Pretext::SignIn => "You said you were signing in, but this grants or moves something",
        Pretext::Send => "You said you were sending money, but this does something else",
        Pretext::Validate => {
            "You said you were validating or syncing your wallet, but this does something else"
        }
    }
}

/// The collections an order pays coin or tokens for. An order that gives an NFT away is judged
/// by what it is paid, not by who made the collection. An "NFT" whose contract is coin or a
/// listed token is no collection: a clean verdict about USDC says nothing about what the
/// payment buys, so it is never taken for one (the decoder already calls such an order red).
fn bid_collections(order: &decode::TypedOrder, chain_id: u64) -> Vec<Address> {
    let pays_in_money = !order.gives.is_empty()
        && order
            .gives
            .iter()
            .all(|item| matches!(item.asset, Asset::Native | Asset::Erc20 { .. }));
    if !pays_in_money {
        return Vec::new();
    }
    let mut collections = Vec::new();
    for item in &order.gets {
        if let Asset::Erc721 { token, .. } | Asset::Erc1155 { token, .. } = item.asset
            && !token.is_zero()
            && tokens::lookup(chain_id, token).is_none()
            && !collections.contains(&token)
        {
            collections.push(token);
        }
    }
    collections
}

/// Gas a plain `approve` or `setApprovalForAll` to zero or false needs is well under this;
/// a revoke asking for more is running something else.
const REVOKE_GAS_CEILING: u64 = 100_000;
/// Permit2 keeps its allowance in a packed slot and costs a little less to clear.
const PERMIT2_REVOKE_GAS_CEILING: u64 = 80_000;

struct RevokeFacts {
    /// `None` for a cancellation that names no token.
    token: Option<Address>,
    erc20_form: bool,
    permit2: bool,
    gas_limit: u64,
}

/// `approveHash(bytes32)` with its one argument.
fn is_hash_approval(data: &[u8]) -> bool {
    let [a, b, c, d, ..] = keccak256("approveHash(bytes32)").0;
    data.len() == 4 + 32 && data.get(..4) == Some(&[a, b, c, d])
}

/// Delay calls that anyone may send and that cannot change the vault: executing the head item
/// once its cooldown has passed, and skipping items whose expiry has passed.
fn delay_open_calls() -> [[u8; 4]; 2] {
    [
        "executeNextTx(address,uint256,bytes,uint8)",
        "skipExpired()",
    ]
    .map(|signature| {
        let [a, b, c, d, ..] = keccak256(signature).0;
        [a, b, c, d]
    })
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
    /// Exactly one of the four calls that take a permission away.
    Revoke {
        /// Which standards a simulation may report this as; an operator revoke cannot tell
        /// ERC-721 from ERC-1155.
        standards: &'static [ApprovalStandard],
        token: Address,
        spender: Option<Address>,
        token_id: Option<U256>,
    },
    /// Exactly `invalidateNonces` or `invalidateUnorderedNonces` on Permit2, which cancel signed
    /// permits and grant nothing. The simulation reports no approval for them, so they are
    /// checked by the absence of any. The ordered form names a token; the unordered one does not.
    Invalidate { token: Option<Address> },
    /// Exactly `cancel(uint256)` from the recorded guardian to its paired vault's canceller,
    /// with no value. It moves the Delay's nonce and grants nothing, so it is checked, like
    /// `Invalidate`, by the absence of any change in its simulation.
    Stop,
    /// Anything else, including contract creation.
    Contract,
}

impl Send {
    /// The four forms of revoke, and nothing that merely resembles one: the length rules out
    /// extra calldata that a contract could read.
    fn revoke(to: Address, call: &Call, len: usize) -> Option<Self> {
        const TWO_WORDS: usize = 4 + 64;
        const THREE_WORDS: usize = 4 + 96;
        const FOUR_WORDS: usize = 4 + 128;
        match *call {
            Call::Approve { spender, value } if len == TWO_WORDS && spender.is_zero() => {
                Some(Self::Revoke {
                    standards: &[ApprovalStandard::Erc721],
                    token: to,
                    spender: None,
                    token_id: Some(value),
                })
            }
            Call::Approve { spender, value } if len == TWO_WORDS && value.is_zero() => {
                Some(Self::Revoke {
                    standards: &[ApprovalStandard::Erc20],
                    token: to,
                    spender: Some(spender),
                    token_id: None,
                })
            }
            Call::SetApprovalForAll {
                operator,
                approved: false,
            } if len == TWO_WORDS => Some(Self::Revoke {
                standards: &[ApprovalStandard::Erc721All, ApprovalStandard::Erc1155All],
                token: to,
                spender: Some(operator),
                token_id: None,
            }),
            Call::Permit2Approve {
                token,
                spender,
                amount,
                expiration: 0,
            } if len == FOUR_WORDS && amount.is_zero() && to == decode::PERMIT2 => {
                Some(Self::Revoke {
                    standards: &[ApprovalStandard::Permit2],
                    token,
                    spender: Some(spender),
                    token_id: None,
                })
            }
            Call::Permit2InvalidateNonces { token, .. }
                if len == THREE_WORDS && to == decode::PERMIT2 =>
            {
                Some(Self::Invalidate { token: Some(token) })
            }
            Call::Permit2InvalidateUnorderedNonces { .. }
                if len == TWO_WORDS && to == decode::PERMIT2 =>
            {
                Some(Self::Invalidate { token: None })
            }
            _ => None,
        }
    }

    fn of(f: &TransactionFields) -> Self {
        let Some(to) = f.to else {
            return Self::Contract;
        };
        if f.data.is_empty() {
            return Self::Native { value: f.value };
        }
        let exact = f.data.len() == ERC20_TRANSFER_LEN && f.value.is_zero();
        let call = decode_calldata(&f.data);
        if f.value.is_zero()
            && let Some(revoke) = Self::revoke(to, &call, f.data.len())
        {
            return revoke;
        }
        match call {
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

/// Gathers every recipient the decoder read, however deeply a multicall or Safe batch nests
/// it: token and NFT transfers, collected fees and swap outputs. A swap in a batch is as able
/// to pay a stranger as the first one. Coin a batch entry forwards is a payment like any of them.
fn collect_recipients(
    call: &Call,
    to: Option<Address>,
    transfers: &mut Vec<Address>,
    swaps: &mut Vec<Address>,
) {
    transfers.extend(decode::value_recipients(call, to));
    for leaf in decode::leaf_calls(call) {
        match leaf {
            Call::Transfer { to, .. }
            | Call::TransferFrom { to, .. }
            | Call::Erc721SafeTransferFrom { to, .. }
            | Call::Erc1155SafeTransferFrom { to, .. }
            | Call::Erc1155SafeBatchTransferFrom { to, .. } => transfers.push(*to),
            Call::CollectFees { recipient, .. } => transfers.push(*recipient),
            Call::Permit2TransferFrom { transfers: moves } => {
                transfers.extend(moves.iter().map(|m| m.to));
            }
            Call::Swap { recipient, .. } => swaps.push(*recipient),
            _ => {}
        }
    }
}

/// What an `execTransaction` to `vault`'s Safe installs, when it sends exactly the guardian
/// replacement this core builds, signed by both owners and paying no gas refund. The sheet's
/// summary and the intent option both read it here, so they cannot disagree.
pub(crate) fn sent_replacement(vault: &VaultRef, data: &[u8]) -> Option<Installed> {
    let Call::SafeExec {
        to,
        value,
        data,
        operation,
        safe_tx_gas,
        base_gas,
        gas_price,
        gas_token,
        refund_receiver,
        signatures,
    } = decode_calldata(data)
    else {
        return None;
    };
    let unpaid = safe_tx_gas.is_zero()
        && base_gas.is_zero()
        && gas_price.is_zero()
        && gas_token == Address::ZERO
        && refund_receiver == Address::ZERO;
    if !unpaid || !is_two_ecdsa_signatures(&signatures) {
        return None;
    }
    replacement_guardian(&vault_config(vault), to, value, &data, operation)
}

/// The parts of a vault's configuration a guardian replacement is rebuilt from. The delay's cooldown and
/// expiry do not appear in the replacement's bytes, so they are left empty.
fn vault_config(vault: &VaultRef) -> VaultConfig {
    VaultConfig {
        chain_id: vault.chain_id,
        safe: vault.safe,
        delay: vault.delay,
        canceller: vault.canceller,
        owner: vault.owner,
        guardian: vault.guardian,
        cooldown_secs: 0,
        expiration_secs: 0,
    }
}

/// Two 65-byte ECDSA signatures with `v` 27 or 28, which is all the core signs with. A `v` of 0 hands
/// the check to a contract and 1 counts an approval the owner made with an earlier call, so neither
/// is the owner's own signature on these bytes.
fn is_two_ecdsa_signatures(signatures: &[u8]) -> bool {
    let (first, second) = signatures.split_at_checked(65).unwrap_or_default();
    [first, second]
        .iter()
        .all(|entry| entry.len() == 65 && matches!(entry.last(), Some(27 | 28)))
}

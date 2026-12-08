//! Deciding which server verdicts count for a request. A verdict is a signed response; it
//! counts only if it verifies, names this exact request and signer, and is the only one that
//! does. Everything else is treated as if the server had not answered.

use alloy_primitives::{Address, U256, hex};
use serde::Deserialize;

use super::types::{ApprovalStandard, Asset, ReasonCode, Verdict};
use crate::signed_response::{self, Binding, TrustAnchor};

/// The longest list of deltas or approvals the server may send.
const MAX_ENTRIES: usize = 128;
/// The longest revert data the server may send.
const MAX_REVERT_BYTES: usize = 1_024;
/// The most reasons the server may attach.
const MAX_RISK_REASONS: usize = 32;
/// The `verdict` tag of a simulation body, so a signed body from another endpoint is never
/// read as a simulation.
const SIMULATION_TAG: &str = "simulation";
/// The `verdict` tag of a risk body.
const RISK_TAG: &str = "risk";
/// The most reasons a risk body may carry.
const MAX_ADDRESS_REASONS: usize = 16;

/// What the simulation of the transaction ended in.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Success,
    /// Revert data as returned by the call.
    Reverted(Vec<u8>),
    /// Rejected before execution, or a body this build cannot fully read.
    Failed,
}

/// A change of the signer's balance, fee excluded.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Delta {
    pub asset: Asset,
    pub negative: bool,
    pub magnitude: U256,
}

/// An allowance or operator change where the signer is the owner.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Approval {
    pub standard: ApprovalStandard,
    pub token: Address,
    pub spender: Address,
    pub token_id: Option<U256>,
    pub amount: Option<U256>,
    pub granted: bool,
}

/// A simulation that counts for one request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CountedSimulation {
    pub outcome: Outcome,
    pub gas_used: u64,
    pub base_fee_per_gas: U256,
    pub block_gas_limit: u64,
    pub deltas: Vec<Delta>,
    pub approvals: Vec<Approval>,
    /// What the server's risk engine found, in the registry's wire names. They can only
    /// raise the outcome, and they count only because the envelope around them verified.
    pub risk: Vec<ReasonCode>,
    pub block_number: u64,
    pub expires_at: u64,
}

/// What a verdict has to name and be bound to.
#[derive(Debug, Clone, Copy)]
pub struct Expected<'a> {
    pub anchor: &'a TrustAnchor,
    /// The later of the system clock and the newest block timestamp.
    pub now: u64,
    pub chain_id: u64,
    /// The signing digest of the request being prepared.
    pub digest: &'a [u8; 32],
    /// The signer's address.
    pub from: Address,
}

/// The one simulation that counts, if exactly one does.
pub fn count_simulation(
    verdicts: &[Verdict],
    expected: &Expected<'_>,
) -> Option<CountedSimulation> {
    let mut counted = verdicts
        .iter()
        .filter_map(|verdict| accept(verdict, expected));
    let first = counted.next()?;
    // Two verdicts that both pass could disagree, and picking either would be a guess.
    counted.next().is_none().then_some(first)
}

fn accept(verdict: &Verdict, expected: &Expected<'_>) -> Option<CountedSimulation> {
    let response = signed_response::verify(
        &verdict.envelope,
        &verdict.request_hash,
        &Binding::Chain {
            chain_id: expected.chain_id,
            min_block: verdict.min_block,
        },
        expected.anchor,
        expected.now,
    )
    .ok()?;
    let body: RawBody = serde_json::from_slice(&response.body).ok()?;
    if body.verdict != SIMULATION_TAG
        || body.digest != hex::encode(expected.digest)
        || body.from.parse::<Address>().ok()? != expected.from
    {
        return None;
    }
    body.into_counted(response.header.block_number, response.header.expires_at)
}

#[derive(Deserialize)]
struct RawBody {
    verdict: String,
    digest: String,
    from: String,
    status: String,
    revert_data: Option<String>,
    gas_used: String,
    base_fee_per_gas: String,
    block_gas_limit: String,
    deltas: Vec<RawDelta>,
    approvals: Vec<RawApproval>,
    risk_reasons: Vec<String>,
}

#[derive(Deserialize)]
struct RawDelta {
    standard: String,
    token: Option<String>,
    token_id: Option<String>,
    amount: String,
}

#[derive(Deserialize)]
struct RawApproval {
    standard: String,
    token: String,
    spender: String,
    token_id: Option<String>,
    amount: Option<String>,
    granted: bool,
}

impl RawBody {
    fn into_counted(self, block_number: u64, expires_at: u64) -> Option<CountedSimulation> {
        if self.deltas.len() > MAX_ENTRIES || self.approvals.len() > MAX_ENTRIES {
            return None;
        }
        let revert = match (self.status.as_str(), self.revert_data.as_deref()) {
            ("reverted", Some(data)) => Some(hex_bytes(data)?),
            (_, None) => None,
            _ => return None,
        };
        let mut simulation = CountedSimulation {
            outcome: Outcome::Failed,
            gas_used: u64::try_from(decimal(&self.gas_used)?).ok()?,
            base_fee_per_gas: decimal(&self.base_fee_per_gas)?,
            block_gas_limit: u64::try_from(decimal(&self.block_gas_limit)?).ok()?,
            deltas: Vec::new(),
            approvals: Vec::new(),
            risk: risk_reasons(&self.risk_reasons)?,
            block_number,
            expires_at,
        };
        let deltas = self
            .deltas
            .iter()
            .map(RawDelta::parse)
            .collect::<Option<Vec<_>>>()?;
        let approvals = self
            .approvals
            .iter()
            .map(RawApproval::parse)
            .collect::<Option<Vec<_>>>()?;
        // An unknown status or standard makes the whole verdict an error, which the policy
        // shows as a failed simulation rather than guessing at the rest. Values that are
        // malformed rather than unknown mean the body cannot be trusted to be ours at all.
        let (Some(deltas), Some(approvals)) = (
            deltas.into_iter().collect::<Option<Vec<Delta>>>(),
            approvals.into_iter().collect::<Option<Vec<Approval>>>(),
        ) else {
            return Some(simulation);
        };
        simulation.outcome = match (self.status.as_str(), revert) {
            ("success", None) => Outcome::Success,
            ("reverted", Some(data)) => Outcome::Reverted(data),
            _ => return Some(simulation),
        };
        simulation.deltas = deltas;
        simulation.approvals = approvals;
        Some(simulation)
    }
}

impl RawDelta {
    /// `None` for a malformed entry, `Some(None)` for one with a standard this build does
    /// not know.
    fn parse(&self) -> Option<Option<Delta>> {
        let asset = match (self.standard.as_str(), &self.token, &self.token_id) {
            ("native", None, None) => Asset::Native,
            ("erc20", Some(token), None) => Asset::Erc20 {
                token: token.parse().ok()?,
            },
            ("erc721", Some(token), Some(id)) => Asset::Erc721 {
                token: token.parse().ok()?,
                token_id: decimal(id)?,
            },
            ("erc1155", Some(token), Some(id)) => Asset::Erc1155 {
                token: token.parse().ok()?,
                token_id: decimal(id)?,
            },
            ("native" | "erc20" | "erc721" | "erc1155", ..) => return None,
            _ => return Some(None),
        };
        let (negative, digits) = match self.amount.strip_prefix('-') {
            Some(rest) => (true, rest),
            None => (false, self.amount.as_str()),
        };
        let magnitude = decimal(digits)?;
        // The API never reports a zero change.
        (!magnitude.is_zero()).then_some(Some(Delta {
            asset,
            negative,
            magnitude,
        }))
    }
}

impl RawApproval {
    /// As [`RawDelta::parse`].
    fn parse(&self) -> Option<Option<Approval>> {
        let standard = match self.standard.as_str() {
            "erc20" => ApprovalStandard::Erc20,
            "erc721" => ApprovalStandard::Erc721,
            "erc721_all" => ApprovalStandard::Erc721All,
            "erc1155_all" => ApprovalStandard::Erc1155All,
            "permit2" => ApprovalStandard::Permit2,
            _ => return Some(None),
        };
        Some(Some(Approval {
            standard,
            token: self.token.parse().ok()?,
            spender: self.spender.parse().ok()?,
            token_id: optional_decimal(self.token_id.as_deref())?,
            amount: optional_decimal(self.amount.as_deref())?,
            granted: self.granted,
        }))
    }
}

/// A code this build does not know could be anything, so it blocks like any other refusal
/// instead of being dropped.
fn risk_reasons(wire: &[String]) -> Option<Vec<ReasonCode>> {
    if wire.len() > MAX_RISK_REASONS {
        return None;
    }
    Some(
        wire.iter()
            .map(|name| ReasonCode::from_wire(name).unwrap_or(ReasonCode::MalformedInput))
            .collect(),
    )
}

/// A decimal `U256` with one spelling: digits only, no sign, no leading zeros.
fn decimal(text: &str) -> Option<U256> {
    let canonical = !text.is_empty()
        && text.bytes().all(|b| b.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    if !canonical {
        return None;
    }
    U256::from_str_radix(text, 10).ok()
}

/// `None` for a malformed value, `Some(None)` for an absent one.
fn optional_decimal(text: Option<&str>) -> Option<Option<U256>> {
    match text {
        Some(text) => decimal(text).map(Some),
        None => Some(None),
    }
}

/// Lowercase hex without prefix, at most [`MAX_REVERT_BYTES`] decoded.
fn hex_bytes(text: &str) -> Option<Vec<u8>> {
    let lowercase = text
        .bytes()
        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if !lowercase || text.len() > MAX_REVERT_BYTES * 2 {
        return None;
    }
    hex::decode(text).ok()
}

/// Why the server was asked about an address.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RiskRole {
    Spender,
    Target,
    Recipient,
}

/// What the server's risk engine found about one address, counted only because its envelope
/// verified for this chain.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RiskVerdict {
    pub address: Address,
    pub role: RiskRole,
    pub reasons: Vec<ReasonCode>,
}

/// What a risk verdict has to be bound to.
#[derive(Debug, Clone, Copy)]
pub struct RiskExpected<'a> {
    pub anchor: &'a TrustAnchor,
    pub now: u64,
    pub chain_id: u64,
}

/// The risk verdicts that count: envelope verified for this chain, body strictly a risk body
/// for this chain, and no other verdict for the same address and role. Two for one key could
/// disagree, so both are dropped.
pub fn count_risk(verdicts: &[Verdict], expected: &RiskExpected<'_>) -> Vec<RiskVerdict> {
    let valid: Vec<RiskVerdict> = verdicts
        .iter()
        .filter_map(|verdict| accept_risk(verdict, expected))
        .collect();
    valid
        .iter()
        .filter(|v| {
            valid
                .iter()
                .filter(|w| w.address == v.address && w.role == v.role)
                .count()
                == 1
        })
        .cloned()
        .collect()
}

fn accept_risk(verdict: &Verdict, expected: &RiskExpected<'_>) -> Option<RiskVerdict> {
    let response = signed_response::verify(
        &verdict.envelope,
        &verdict.request_hash,
        &Binding::Chain {
            chain_id: expected.chain_id,
            min_block: verdict.min_block,
        },
        expected.anchor,
        expected.now,
    )
    .ok()?;
    let body: RawRisk = serde_json::from_slice(&response.body).ok()?;
    if body.verdict != RISK_TAG
        || decimal(&body.chain_id)? != U256::from(expected.chain_id)
        || body.reasons.len() > MAX_ADDRESS_REASONS
    {
        return None;
    }
    let role = match body.role.as_str() {
        "spender" => RiskRole::Spender,
        "target" => RiskRole::Target,
        "recipient" => RiskRole::Recipient,
        _ => return None,
    };
    Some(RiskVerdict {
        address: body.address.parse().ok()?,
        role,
        reasons: risk_reasons(&body.reasons)?,
    })
}

/// The fields the core reads are typed; the rest of the body is display data for the app and
/// has to be present but is not interpreted here.
#[derive(Deserialize)]
#[allow(
    dead_code,
    reason = "parsed to require the full shape, read by the app"
)]
struct RawRisk {
    verdict: String,
    chain_id: String,
    address: String,
    role: String,
    level: String,
    kind: String,
    reasons: Vec<String>,
    facts: serde_json::Value,
    checked_at: String,
}

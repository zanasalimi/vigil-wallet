//! What the signing policy returns, in the shapes the contract names. Every conversion goes
//! from the core's types to these; nothing in this file decides anything.

use vigil_core::decode::Item;
use vigil_core::policy as core;

use super::ReasonCode;
use super::request::{Requester, Signer};

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum Severity {
    Info,
    Caution,
    Red,
}

impl From<core::Severity> for Severity {
    fn from(severity: core::Severity) -> Self {
        match severity {
            core::Severity::Info => Self::Info,
            core::Severity::Caution => Self::Caution,
            core::Severity::Red => Self::Red,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum Asset {
    Native,
    Erc20 { token: String },
    Erc721 { token: String, token_id: String },
    Erc1155 { token: String, token_id: String },
}

impl From<core::Asset> for Asset {
    fn from(asset: core::Asset) -> Self {
        match asset {
            core::Asset::Native => Self::Native,
            core::Asset::Erc20 { token } => Self::Erc20 {
                token: token.to_string(),
            },
            core::Asset::Erc721 { token, token_id } => Self::Erc721 {
                token: token.to_string(),
                token_id: token_id.to_string(),
            },
            core::Asset::Erc1155 { token, token_id } => Self::Erc1155 {
                token: token.to_string(),
                token_id: token_id.to_string(),
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Amount {
    pub asset: Asset,
    /// Base units; signed in deltas.
    pub raw: String,
    /// Full precision with symbol and a true minus, such as "−0.05 ETH". `None` without
    /// readable metadata.
    pub display: Option<String>,
}

impl From<core::Amount> for Amount {
    fn from(amount: core::Amount) -> Self {
        Self {
            asset: amount.asset.into(),
            raw: amount.raw,
            display: amount.display,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SummaryLine {
    pub severity: Severity,
    pub reason: Option<ReasonCode>,
    pub text: String,
}

impl From<Item> for SummaryLine {
    fn from(line: Item) -> Self {
        Self {
            severity: line.severity.into(),
            reason: line.reason.map(Into::into),
            text: line.text,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TokenTransfer {
    pub recipient: String,
    pub amount: Amount,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TransactionSummary {
    /// `None` for contract creation.
    pub to: Option<String>,
    pub value: Amount,
    /// Exact ERC-20 `transfer(address,uint256)` calldata.
    pub transfer: Option<TokenTransfer>,
    /// Calldata, for the raw view.
    pub data: Vec<u8>,
    pub nonce: u64,
    pub gas_limit: u64,
    /// Gas price for legacy transactions.
    pub max_fee_per_gas: String,
    /// `None` for legacy transactions.
    pub max_priority_fee_per_gas: Option<String>,
    /// `gas_limit × max_fee_per_gas`.
    pub fee_cap: Amount,
    /// From the context, shown as an estimate.
    pub l1_fee_estimate: Option<Amount>,
}

impl From<core::TransactionSummary> for TransactionSummary {
    fn from(tx: core::TransactionSummary) -> Self {
        Self {
            to: tx.to.map(|to| to.to_string()),
            value: tx.value.into(),
            transfer: tx.transfer.map(|transfer| TokenTransfer {
                recipient: transfer.recipient.to_string(),
                amount: transfer.amount.into(),
            }),
            data: tx.data,
            nonce: tx.nonce,
            gas_limit: tx.gas_limit,
            max_fee_per_gas: tx.max_fee_per_gas.to_string(),
            max_priority_fee_per_gas: tx.max_priority_fee_per_gas.map(|fee| fee.to_string()),
            fee_cap: tx.fee_cap.into(),
            l1_fee_estimate: tx.l1_fee_estimate.map(Into::into),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum SimulationStatus {
    Success,
    /// Decoded `Error(string)` or `Panic(uint256)`, sanitised, at most 120 characters.
    Reverted {
        reason: Option<String>,
    },
    Failed,
}

impl From<core::SimulationStatus> for SimulationStatus {
    fn from(status: core::SimulationStatus) -> Self {
        match status {
            core::SimulationStatus::Success => Self::Success,
            core::SimulationStatus::Reverted { reason } => Self::Reverted { reason },
            core::SimulationStatus::Failed => Self::Failed,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ApprovalStandard {
    Erc20,
    Erc721,
    Erc721All,
    Erc1155All,
    Permit2,
}

impl From<core::ApprovalStandard> for ApprovalStandard {
    fn from(standard: core::ApprovalStandard) -> Self {
        match standard {
            core::ApprovalStandard::Erc20 => Self::Erc20,
            core::ApprovalStandard::Erc721 => Self::Erc721,
            core::ApprovalStandard::Erc721All => Self::Erc721All,
            core::ApprovalStandard::Erc1155All => Self::Erc1155All,
            core::ApprovalStandard::Permit2 => Self::Permit2,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ApprovalChange {
    pub standard: ApprovalStandard,
    pub token: String,
    pub spender: String,
    pub token_id: Option<String>,
    pub amount: Option<Amount>,
    pub unlimited: bool,
    pub granted: bool,
}

impl From<core::ApprovalChange> for ApprovalChange {
    fn from(change: core::ApprovalChange) -> Self {
        Self {
            standard: change.standard.into(),
            token: change.token.to_string(),
            spender: change.spender.to_string(),
            token_id: change.token_id.map(|id| id.to_string()),
            amount: change.amount.map(Into::into),
            unlimited: change.unlimited,
            granted: change.granted,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Simulation {
    pub status: SimulationStatus,
    pub deltas: Vec<Amount>,
    pub approvals: Vec<ApprovalChange>,
    pub gas_used: u64,
    pub block_number: u64,
    /// The sheet asks for a fresh verdict when fewer than 10 s remain.
    pub expires_at: u64,
}

impl From<core::Simulation> for Simulation {
    fn from(simulation: core::Simulation) -> Self {
        Self {
            status: simulation.status.into(),
            deltas: simulation.deltas.into_iter().map(Into::into).collect(),
            approvals: simulation.approvals.into_iter().map(Into::into).collect(),
            gas_used: simulation.gas_used,
            block_number: simulation.block_number,
            expires_at: simulation.expires_at,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum SummaryKind {
    Transaction,
    PersonalMessage,
    TypedData,
}

impl From<core::SummaryKind> for SummaryKind {
    fn from(kind: core::SummaryKind) -> Self {
        match kind {
            core::SummaryKind::Transaction => Self::Transaction,
            core::SummaryKind::PersonalMessage => Self::PersonalMessage,
            core::SummaryKind::TypedData => Self::TypedData,
        }
    }
}

/// Extensible. Display-ready description of exactly what is signed, built by the core from
/// the request bytes, the verdicts that count and the context.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Summary {
    pub kind: SummaryKind,
    pub requester: Requester,
    pub signer: Signer,
    /// EIP-55 address of the signer.
    pub from: String,
    pub chain_id: u64,
    pub chain_name: String,
    pub transaction: Option<TransactionSummary>,
    /// Personal message, sanitised, full length.
    pub message: Option<String>,
    /// Decoder findings in display order.
    pub lines: Vec<SummaryLine>,
    /// Only from a verdict that counts for this request.
    pub simulation: Option<Simulation>,
}

impl From<core::Summary> for Summary {
    fn from(summary: core::Summary) -> Self {
        Self {
            kind: summary.kind.into(),
            requester: summary.requester.into(),
            signer: summary.signer.into(),
            from: summary.from.to_string(),
            chain_id: summary.chain_id,
            chain_name: summary.chain_name,
            transaction: summary.transaction.map(Into::into),
            message: summary.message,
            lines: summary.lines.into_iter().map(Into::into).collect(),
            simulation: summary.simulation.map(Into::into),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PolicyOutcome {
    Allowed,
    Caution { reasons: Vec<ReasonCode> },
    Blocked { reasons: Vec<ReasonCode> },
}

impl From<core::PolicyOutcome> for PolicyOutcome {
    fn from(outcome: core::PolicyOutcome) -> Self {
        match outcome {
            core::PolicyOutcome::Allowed => Self::Allowed,
            core::PolicyOutcome::Caution { reasons } => Self::Caution {
                reasons: reasons.into_iter().map(Into::into).collect(),
            },
            core::PolicyOutcome::Blocked { reasons } => Self::Blocked {
                reasons: reasons.into_iter().map(Into::into).collect(),
            },
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Prepared {
    pub summary: Summary,
    pub outcome: PolicyOutcome,
    /// `SHA-256("vigil-sign-v1" || kind || chain_id || payload)`.
    pub digest: Vec<u8>,
    /// What the user confirms.
    pub confirm_digest: Vec<u8>,
}

impl From<core::Prepared> for Prepared {
    fn from(prepared: core::Prepared) -> Self {
        Self {
            summary: prepared.summary.into(),
            outcome: prepared.outcome.into(),
            digest: prepared.digest.to_vec(),
            confirm_digest: prepared.confirm_digest.to_vec(),
        }
    }
}

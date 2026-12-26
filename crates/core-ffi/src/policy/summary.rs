//! What the signing policy returns, in the shapes the contract names. Every conversion goes
//! from the core's types to these; nothing in this file decides anything.

use vigil_core::decode::Item;
use vigil_core::policy as core;

use super::ReasonCode;
use super::request::{Intent, Requester};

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
    /// True when the symbol and decimals come from the native coin or the core's own token
    /// list; false when the app supplied them, so they are shown but not relied on.
    pub metadata_verified: bool,
}

impl From<core::Amount> for Amount {
    fn from(amount: core::Amount) -> Self {
        Self {
            asset: amount.asset.into(),
            raw: amount.raw,
            display: amount.display,
            metadata_verified: amount.metadata_verified,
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
    /// The core's verified registry name for `to`, set only for a call with data.
    pub to_name: Option<String>,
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
            to_name: tx.to_name,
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

/// The sheet's "From" row: the wallet's name from the list and the address of the key that
/// signs. The name is empty where no list was consulted (the advisory preview, guardian keys).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FromRow {
    pub name: String,
    /// EIP-55.
    pub address: String,
}

/// Extensible. Display-ready description of exactly what is signed, built by the core from
/// the request bytes, the verdicts that count and the context.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Summary {
    pub kind: SummaryKind,
    pub requester: Requester,
    /// The wallet that signs, by the address of its key.
    pub from: FromRow,
    pub chain_id: u64,
    pub chain_name: String,
    pub transaction: Option<TransactionSummary>,
    /// Personal message, sanitised, full length.
    pub message: Option<String>,
    /// Decoder findings in display order.
    pub lines: Vec<SummaryLine>,
    /// Only from a verdict that counts for this request.
    pub simulation: Option<Simulation>,
    /// Set when `kind` is `TypedData`.
    pub typed_data: Option<TypedDataSummary>,
    /// The authorisations of a type-4 transaction.
    pub delegations: Vec<Delegation>,
    /// Decoded and nested calls, depth at most three.
    pub calls: Vec<DecodedCall>,
    /// The answer from the context, echoed so the confirmation covers it.
    pub intent: Option<Intent>,
    /// What comparing that answer with the request found; `None` without an answer.
    pub intent_status: Option<IntentResult>,
    /// Set for a vault creation and for a Safe transaction.
    pub vault: Option<crate::vault::VaultSummary>,
    /// Set for a `setApprovalForAll` that grants.
    pub operator_grant: Option<OperatorGrant>,
}

/// An operator's grant over every item the wallet holds in a collection, read from the call.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OperatorGrant {
    /// EIP-55.
    pub operator: String,
    /// The core registry's brand for the operator, otherwise a shortened address.
    pub operator_label: String,
    /// The label is a name from the core's verified registry, not a short address.
    pub operator_verified: bool,
    /// EIP-55.
    pub collection: String,
    /// The core's own name for the collection, otherwise a shortened address.
    pub collection_label: String,
    /// Always true: this approval has no per-item form.
    pub all_items: bool,
    /// "Until you revoke it".
    pub lasts: String,
    /// The transaction carries no value, so nothing leaves the wallet with it.
    pub leaves_nothing_now: bool,
}

impl From<core::OperatorGrant> for OperatorGrant {
    fn from(grant: core::OperatorGrant) -> Self {
        Self {
            operator: grant.operator.to_string(),
            operator_label: grant.operator_label,
            operator_verified: grant.operator_verified,
            collection: grant.collection.to_string(),
            collection_label: grant.collection_label,
            all_items: grant.all_items,
            lasts: grant.lasts,
            leaves_nothing_now: grant.leaves_nothing_now,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum IntentResult {
    Matched,
    /// The derived option was compared and nothing differed: the request does what it says,
    /// which is not the same as doing what the user meant.
    Acknowledged,
    /// "Something else" was picked: the core named what the request is, but had nothing to compare
    /// it with. Nothing was checked.
    Described,
    Mismatch,
    Unsure,
    /// There was no simulation that ran to the end to compare against.
    NotCompared,
}

impl From<core::IntentResult> for IntentResult {
    fn from(result: core::IntentResult) -> Self {
        match result {
            core::IntentResult::Matched => Self::Matched,
            core::IntentResult::Acknowledged => Self::Acknowledged,
            core::IntentResult::Described => Self::Described,
            core::IntentResult::Mismatch => Self::Mismatch,
            core::IntentResult::Unsure => Self::Unsure,
            core::IntentResult::NotCompared => Self::NotCompared,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TypedDataKind {
    Eip2612Permit,
    Permit2Single,
    Permit2Batch,
    Permit2TransferFrom,
    Permit2BatchTransferFrom,
    SeaportOrder,
    ContractAccountMessage,
}

impl From<core::TypedDataKind> for TypedDataKind {
    fn from(kind: core::TypedDataKind) -> Self {
        match kind {
            core::TypedDataKind::Eip2612Permit => Self::Eip2612Permit,
            core::TypedDataKind::Permit2Single => Self::Permit2Single,
            core::TypedDataKind::Permit2Batch => Self::Permit2Batch,
            core::TypedDataKind::Permit2TransferFrom => Self::Permit2TransferFrom,
            core::TypedDataKind::Permit2BatchTransferFrom => Self::Permit2BatchTransferFrom,
            core::TypedDataKind::SeaportOrder => Self::SeaportOrder,
            core::TypedDataKind::ContractAccountMessage => Self::ContractAccountMessage,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DomainSummary {
    /// Sanitised.
    pub name: Option<String>,
    pub version: Option<String>,
    pub chain_id: Option<String>,
    /// EIP-55.
    pub verifying_contract: Option<String>,
    /// "Permit2" or "Seaport 1.6"; `None` unless the contract is compiled into the core.
    pub verifying_contract_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Grant {
    pub token: String,
    pub spender: String,
    pub amount: Amount,
    pub unlimited: bool,
    /// Permit deadline or Permit2 expiration, unix seconds.
    pub expires_at: Option<u64>,
    /// Permit2 signature-transfer variants.
    pub single_use: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OrderItem {
    pub asset: Asset,
    pub amount: Option<Amount>,
    pub any_of_collection: bool,
    pub recipient: Option<String>,
}

impl From<core::OrderItem> for OrderItem {
    fn from(item: core::OrderItem) -> Self {
        Self {
            asset: item.asset.into(),
            amount: item.amount.map(Into::into),
            any_of_collection: item.any_of_collection,
            recipient: item.recipient.map(|r| r.to_string()),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OrderSummary {
    pub gives: Vec<OrderItem>,
    /// Consideration paid to the signer.
    pub gets: Vec<OrderItem>,
    pub others_get: Vec<OrderItem>,
    pub expires_at: u64,
    pub zone: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Delegation {
    pub delegate: String,
    pub chain_id: String,
    pub nonce: u64,
    /// The zero address, which removes a delegation.
    pub clears: bool,
}

impl From<core::Delegation> for Delegation {
    fn from(d: core::Delegation) -> Self {
        Self {
            delegate: d.delegate.to_string(),
            chain_id: d.chain_id.to_string(),
            nonce: d.nonce,
            clears: d.clears,
        }
    }
}

/// Sanitised, at most 512 entries.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TypedField {
    pub path: String,
    pub value: String,
}

impl From<core::TypedField> for TypedField {
    fn from(f: core::TypedField) -> Self {
        Self {
            path: f.path,
            value: f.value,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct DecodedCall {
    pub depth: u8,
    pub to: String,
    /// Four bytes.
    pub selector: Vec<u8>,
    /// "approve", "transferFrom"; `None` when unknown.
    pub name: Option<String>,
    pub args: Vec<TypedField>,
}

impl From<core::DecodedCall> for DecodedCall {
    fn from(c: core::DecodedCall) -> Self {
        Self {
            depth: c.depth,
            to: c.to.map(|a| a.to_string()).unwrap_or_default(),
            selector: c.selector.to_vec(),
            name: c.name.map(str::to_owned),
            args: c.args.into_iter().map(Into::into).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TypedDataSummary {
    pub kind: TypedDataKind,
    pub primary_type: String,
    pub domain: DomainSummary,
    /// At most 64.
    pub grants: Vec<Grant>,
    pub order: Option<OrderSummary>,
    /// The raw view.
    pub fields: Vec<TypedField>,
}

impl From<core::TypedDataSummary> for TypedDataSummary {
    fn from(t: core::TypedDataSummary) -> Self {
        Self {
            kind: t.kind.into(),
            primary_type: t.primary_type,
            domain: DomainSummary {
                name: t.domain.name,
                version: t.domain.version,
                chain_id: Some(t.domain.chain_id),
                verifying_contract: Some(t.domain.verifying_contract),
                verifying_contract_label: t.domain.verifying_contract_label,
            },
            grants: t
                .grants
                .into_iter()
                .map(|g| Grant {
                    token: g.token.to_string(),
                    spender: g.spender.to_string(),
                    amount: g.amount.into(),
                    unlimited: g.unlimited,
                    expires_at: g.expires_at,
                    single_use: g.single_use,
                })
                .collect(),
            order: t.order.map(|o| OrderSummary {
                gives: o.gives.into_iter().map(Into::into).collect(),
                gets: o.gets.into_iter().map(Into::into).collect(),
                others_get: o.others_get.into_iter().map(Into::into).collect(),
                expires_at: o.expires_at,
                zone: o.zone.map(|z| z.to_string()),
            }),
            fields: t.fields.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<core::Summary> for Summary {
    fn from(summary: core::Summary) -> Self {
        Self {
            kind: summary.kind.into(),
            requester: summary.requester.into(),
            from: FromRow {
                name: String::new(),
                address: summary.from.to_string(),
            },
            chain_id: summary.chain_id,
            chain_name: summary.chain_name,
            transaction: summary.transaction.map(Into::into),
            message: summary.message,
            lines: summary.lines.into_iter().map(Into::into).collect(),
            simulation: summary.simulation.map(Into::into),
            typed_data: summary.typed_data.map(Into::into),
            delegations: summary.delegations.into_iter().map(Into::into).collect(),
            calls: summary.calls.into_iter().map(Into::into).collect(),
            intent: summary.intent.map(Into::into),
            intent_status: summary.intent_status.map(Into::into),
            vault: summary.vault.map(Into::into),
            operator_grant: summary.operator_grant.map(Into::into),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PolicyOutcome {
    Allowed,
    Caution {
        reasons: Vec<ReasonCode>,
    },
    Blocked {
        reasons: Vec<ReasonCode>,
    },
    /// An admin call the core built itself: signable with the password only, never with presence
    /// alone. The reasons say what is being changed.
    Guarded {
        reasons: Vec<ReasonCode>,
    },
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
            core::PolicyOutcome::Guarded { reasons } => Self::Guarded {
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

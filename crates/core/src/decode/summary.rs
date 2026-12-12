use alloy_primitives::{Address, U256};

pub use crate::policy::Asset;
pub use crate::reason::ReasonCode;

/// How loudly the app should present a finding. Ordered so that `max` gives the overall level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Severity {
    Info,
    Caution,
    Red,
}

/// One plain-language line of a summary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Item {
    pub severity: Severity,
    pub reason: Option<ReasonCode>,
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SummaryKind {
    Transaction,
    PersonalMessage,
    TypedData,
    Authorization,
}

/// One leaf of typed data or one argument of a call, as `path = value`, already sanitised.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypedField {
    pub path: String,
    pub value: String,
}

/// One EIP-7702 authorisation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Delegation {
    pub delegate: Address,
    pub chain_id: U256,
    pub nonce: u64,
    /// The zero address, which removes a delegation.
    pub clears: bool,
}

/// A call found in calldata, in the order a reader meets them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DecodedCall {
    pub depth: u8,
    pub to: Option<Address>,
    pub selector: [u8; 4],
    pub name: Option<&'static str>,
    pub args: Vec<TypedField>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TypedDataKind {
    Eip2612Permit,
    Permit2Single,
    Permit2Batch,
    Permit2TransferFrom,
    Permit2BatchTransferFrom,
    SeaportOrder,
    ContractAccountMessage,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypedDomain {
    pub name: Option<String>,
    pub version: Option<String>,
    pub chain_id: U256,
    pub verifying_contract: Address,
    /// Set only for contracts compiled into the core.
    pub label: Option<&'static str>,
}

/// Permission to spend a token, from a permit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypedGrant {
    pub token: Address,
    pub spender: Address,
    pub amount: U256,
    pub unlimited: bool,
    /// Permit deadline or Permit2 expiration, saturated to `u64::MAX`.
    pub expires_at: Option<u64>,
    pub single_use: bool,
    /// The nonce a Permit2 allowance permit names; `None` for every other kind of permit.
    pub nonce: Option<U256>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypedOrderItem {
    pub asset: Asset,
    /// `None` for an item with no single amount, such as one NFT of a collection.
    pub amount: Option<U256>,
    pub any_of_collection: bool,
    pub recipient: Option<Address>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypedOrder {
    pub gives: Vec<TypedOrderItem>,
    pub gets: Vec<TypedOrderItem>,
    pub others_get: Vec<TypedOrderItem>,
    pub expires_at: u64,
    pub zone: Option<Address>,
}

/// The structure behind a typed-data sheet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypedData {
    pub kind: TypedDataKind,
    pub primary_type: String,
    pub domain: TypedDomain,
    pub grants: Vec<TypedGrant>,
    pub order: Option<TypedOrder>,
    pub fields: Vec<TypedField>,
}

/// What the user is about to sign, in order of appearance.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Summary {
    pub kind: SummaryKind,
    pub items: Vec<Item>,
    pub typed_data: Option<TypedData>,
    pub delegations: Vec<Delegation>,
    pub calls: Vec<DecodedCall>,
    /// Every address given a permission, for the policy to look up.
    pub spenders: Vec<Address>,
}

impl Summary {
    pub fn new(kind: SummaryKind) -> Self {
        Self {
            kind,
            items: Vec::new(),
            typed_data: None,
            delegations: Vec::new(),
            calls: Vec::new(),
            spenders: Vec::new(),
        }
    }

    pub(crate) fn info(&mut self, text: impl Into<String>) {
        self.items.push(Item {
            severity: Severity::Info,
            reason: None,
            text: text.into(),
        });
    }

    pub(crate) fn flag(&mut self, severity: Severity, reason: ReasonCode, text: impl Into<String>) {
        self.items.push(Item {
            severity,
            reason: Some(reason),
            text: text.into(),
        });
    }

    /// Most severe item; `Info` for an empty summary.
    pub fn severity(&self) -> Severity {
        self.items
            .iter()
            .map(|i| i.severity)
            .max()
            .unwrap_or(Severity::Info)
    }

    /// Distinct reasons in order of first appearance.
    pub fn reasons(&self) -> Vec<ReasonCode> {
        let mut out: Vec<ReasonCode> = Vec::new();
        for reason in self.items.iter().filter_map(|i| i.reason) {
            if !out.contains(&reason) {
                out.push(reason);
            }
        }
        out
    }

    pub fn refusal_reasons(&self) -> Vec<ReasonCode> {
        self.reasons()
            .into_iter()
            .filter(|r| r.is_refusal())
            .collect()
    }
}

/// The request must not be signed. Nothing here is user data, so it is safe to log.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("signing request refused")]
pub struct Refusal {
    pub reasons: Vec<ReasonCode>,
}

impl Refusal {
    pub(crate) fn new(reason: ReasonCode) -> Self {
        Self {
            reasons: vec![reason],
        }
    }

    pub(crate) fn malformed() -> Self {
        Self::new(ReasonCode::MalformedInput)
    }
}

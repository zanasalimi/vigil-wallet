use std::fmt;

/// How loudly the app should present a finding. Ordered so that `max` gives the overall level.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Severity {
    Info,
    Caution,
    Red,
}

/// Stable machine reasons. The strings are part of the app contract: never rename one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ReasonCode {
    // Refusals: the request is never signable.
    EthSignUnsupported,
    BinaryMessage,
    HashShapedMessage,
    EmptyMessage,
    UnsupportedTypedData,
    DomainChainMismatch,
    DomainIncomplete,
    ChainIdMismatch,
    PreEip155,
    Eip7702NotAllowed,
    UnsupportedTransactionType,
    MalformedInput,
    InputTooLarge,
    // Findings on something that can still be signed after a warning.
    UnlimitedApproval,
    FarExpiry,
    ApprovalForAll,
    UnknownCalldata,
    NestedTooDeep,
    ContractCreation,
    SafeDelegatecall,
    SafeAdminCall,
    ControlCharacters,
    OffchainOrder,
    UnknownVerifyingContract,
    WitnessPayload,
    Eip7702Delegation,
    Eip7702AnyChain,
}

impl ReasonCode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::EthSignUnsupported => "eth_sign_unsupported",
            Self::BinaryMessage => "binary_message",
            Self::HashShapedMessage => "hash_shaped_message",
            Self::EmptyMessage => "empty_message",
            Self::UnsupportedTypedData => "unsupported_typed_data",
            Self::DomainChainMismatch => "domain_chain_mismatch",
            Self::DomainIncomplete => "domain_incomplete",
            Self::ChainIdMismatch => "chain_id_mismatch",
            Self::PreEip155 => "pre_eip155",
            Self::Eip7702NotAllowed => "eip7702_not_allowed",
            Self::UnsupportedTransactionType => "unsupported_transaction_type",
            Self::MalformedInput => "malformed_input",
            Self::InputTooLarge => "input_too_large",
            Self::UnlimitedApproval => "unlimited_approval",
            Self::FarExpiry => "far_expiry",
            Self::ApprovalForAll => "approval_for_all",
            Self::UnknownCalldata => "unknown_calldata",
            Self::NestedTooDeep => "nested_too_deep",
            Self::ContractCreation => "contract_creation",
            Self::SafeDelegatecall => "safe_delegatecall",
            Self::SafeAdminCall => "safe_admin_call",
            Self::ControlCharacters => "control_characters",
            Self::OffchainOrder => "offchain_order",
            Self::UnknownVerifyingContract => "unknown_verifying_contract",
            Self::WitnessPayload => "witness_payload",
            Self::Eip7702Delegation => "eip7702_delegation",
            Self::Eip7702AnyChain => "eip7702_any_chain",
        }
    }

    /// True for reasons that make a request unsignable. The policy layer applies this to
    /// summaries too, so a decoder that still produces a readable summary (for example
    /// typed data of an unknown type) cannot slip past the refusal rules.
    pub const fn is_refusal(self) -> bool {
        matches!(
            self,
            Self::EthSignUnsupported
                | Self::BinaryMessage
                | Self::HashShapedMessage
                | Self::EmptyMessage
                | Self::UnsupportedTypedData
                | Self::DomainChainMismatch
                | Self::DomainIncomplete
                | Self::ChainIdMismatch
                | Self::PreEip155
                | Self::Eip7702NotAllowed
                | Self::UnsupportedTransactionType
                | Self::MalformedInput
                | Self::InputTooLarge
        )
    }
}

impl fmt::Display for ReasonCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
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

/// What the user is about to sign, in order of appearance.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Summary {
    pub kind: SummaryKind,
    pub items: Vec<Item>,
}

impl Summary {
    pub(crate) fn new(kind: SummaryKind) -> Self {
        Self {
            kind,
            items: Vec::new(),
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

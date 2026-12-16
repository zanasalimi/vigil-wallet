//! The reason code registry. One list for every layer: decoders, signing policy, risk
//! verdicts and the app's own checks use these wire names, and a code is never renamed or
//! reused.

use std::fmt;

/// How a reason changes what the user may do. Ordered so that `max` gives the outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Level {
    /// Signable after a deliberate confirmation.
    Caution,
    /// Not signable; the sheet shows why and offers no confirm control.
    Red,
    /// Never signable, whatever else is true.
    Refused,
}

impl Level {
    /// Both red and refused requests are blocked.
    pub const fn blocks(self) -> bool {
        matches!(self, Self::Red | Self::Refused)
    }
}

macro_rules! registry {
    ($($variant:ident => $wire:literal, $level:ident, $app:literal;)+) => {
        /// Stable machine reasons. The wire strings are part of the contract.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum ReasonCode {
            $($variant,)+
        }

        impl ReasonCode {
            /// Every code, in registry order.
            pub const ALL: &'static [Self] = &[$(Self::$variant,)+];

            pub const fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $wire,)+
                }
            }

            pub const fn level(self) -> Level {
                match self {
                    $(Self::$variant => Level::$level,)+
                }
            }

            /// True for the codes only the app can raise, which it passes to the core as
            /// client cautions.
            pub const fn raised_by_app(self) -> bool {
                match self {
                    $(Self::$variant => $app,)+
                }
            }
        }
    };
}

registry! {
    EthSignUnsupported => "eth_sign_unsupported", Refused, false;
    BinaryMessage => "binary_message", Refused, false;
    HashShapedMessage => "hash_shaped_message", Refused, false;
    EmptyMessage => "empty_message", Refused, false;
    UnsupportedTypedData => "unsupported_typed_data", Refused, false;
    TypedDataDisabled => "typed_data_disabled", Refused, false;
    DomainChainMismatch => "domain_chain_mismatch", Refused, false;
    DomainIncomplete => "domain_incomplete", Refused, false;
    DomainUnexpectedField => "domain_unexpected_field", Refused, false;
    ChainIdMismatch => "chain_id_mismatch", Refused, false;
    UnknownChain => "unknown_chain", Refused, false;
    PreEip155 => "pre_eip155", Refused, false;
    Eip7702NotAllowed => "eip7702_not_allowed", Refused, false;
    UnsupportedTransactionType => "unsupported_transaction_type", Refused, false;
    SafeDelegatecall => "safe_delegatecall", Refused, false;
    MalformedInput => "malformed_input", Refused, false;
    InputTooLarge => "input_too_large", Refused, false;
    InvalidUri => "invalid_uri", Refused, false;
    SchemeNotAllowed => "scheme_not_allowed", Refused, false;
    RequestExpired => "request_expired", Refused, false;
    ReservedName => "reserved_name", Refused, false;
    SafeRefundParams => "safe_refund_params", Refused, false;
    VaultRequestExternal => "vault_request_external", Refused, false;
    SafeNotPaired => "safe_not_paired", Refused, false;
    ReplacementAttempts => "replacement_attempts", Refused, false;
    AccountReserved => "account_reserved", Refused, false;
    NotVaultOwner => "not_vault_owner", Refused, false;
    WalletNotListed => "wallet_not_listed", Refused, false;
    WatchOnly => "watch_only", Refused, false;
    SpenderIsEoa => "spender_is_eoa", Red, true;
    HiddenTransfer => "hidden_transfer", Red, false;
    OrderNoPayment => "order_no_payment", Red, false;
    OverlayDetected => "overlay_detected", Red, true;
    ImplementationChanged => "implementation_changed", Red, true;
    VerifyingContractLookalike => "verifying_contract_lookalike", Red, false;
    SafeAdminCall => "safe_admin_call", Red, false;
    DelayConfigChange => "delay_config_change", Red, false;
    FeeAbsurd => "fee_absurd", Red, false;
    GasLimitAbsurd => "gas_limit_absurd", Red, false;
    VaultWrongChain => "vault_wrong_chain", Red, false;
    NestedTooDeep => "nested_too_deep", Red, false;
    NonCanonicalCalldata => "non_canonical_calldata", Red, false;
    IntentMismatch => "intent_mismatch", Red, false;
    PhishingDomain => "phishing_domain", Red, false;
    PhishingAddress => "phishing_address", Red, false;
    HackFlagRed => "hack_flag_red", Red, false;
    TooManyParties => "too_many_parties", Red, false;
    Permit2NonceUnverified => "permit2_nonce_unverified", Red, false;
    UnlimitedApproval => "unlimited_approval", Caution, false;
    FarExpiry => "far_expiry", Caution, false;
    ApprovalForAll => "approval_for_all", Caution, false;
    NoSlippageProtection => "no_slippage_protection", Caution, false;
    RecipientNotSender => "recipient_not_sender", Caution, false;
    OffchainOrder => "offchain_order", Caution, false;
    ContractSignature => "contract_signature", Caution, false;
    IntentUnsure => "intent_unsure", Caution, false;
    IntentChanged => "intent_changed", Caution, true;
    RiskIncomplete => "risk_incomplete", Caution, false;
    UnverifiedContract => "unverified_contract", Caution, false;
    QrFunctionCall => "qr_function_call", Caution, false;
    UnknownCalldata => "unknown_calldata", Caution, false;
    ContractCreation => "contract_creation", Caution, false;
    UnknownVerifyingContract => "unknown_verifying_contract", Caution, false;
    Eip7702Delegation => "eip7702_delegation", Caution, false;
    Eip7702AnyChain => "eip7702_any_chain", Caution, false;
    UnknownTokenOutflow => "unknown_token_outflow", Caution, false;
    SpenderUnknown => "spender_unknown", Caution, false;
    SpenderYoung => "spender_young", Caution, false;
    UpgradeableContract => "upgradeable_contract", Caution, false;
    EnvOpcodeOnValuePath => "env_opcode_on_value_path", Caution, false;
    HackFlagCaution => "hack_flag_caution", Caution, false;
    AddressLookalike => "address_lookalike", Caution, true;
    ClipboardMismatch => "clipboard_mismatch", Caution, true;
    ControlCharacters => "control_characters", Caution, true;
    UrlInText => "url_in_text", Caution, true;
    IdnDomain => "idn_domain", Caution, true;
    TokenSymbolMismatch => "token_symbol_mismatch", Caution, true;
    RecipientNameChanged => "recipient_name_changed", Caution, true;
    RecipientIsContract => "recipient_is_contract", Caution, true;
    RecipientDelegated => "recipient_delegated", Caution, true;
    SourcesDisagree => "sources_disagree", Caution, true;
    ReplacesPending => "replaces_pending", Caution, true;
    DappDomainUnconfirmed => "dapp_domain_unconfirmed", Caution, true;
    ContractCall => "contract_call", Caution, false;
    PersonalMessage => "personal_message", Caution, false;
    DeltaMismatch => "delta_mismatch", Caution, false;
    VerdictUnavailable => "verdict_unavailable", Caution, false;
    SimulationFailed => "simulation_failed", Caution, false;
    SimulationReverted => "simulation_reverted", Caution, false;
    DelayBypass => "delay_bypass", Caution, false;
    VaultStateUnverified => "vault_state_unverified", Caution, false;
    GuardianTopupOverCap => "guardian_topup_over_cap", Caution, false;
}

impl ReasonCode {
    /// Parses a wire name. `None` for anything not in the registry.
    pub fn from_wire(wire: &str) -> Option<Self> {
        Self::ALL.iter().copied().find(|code| code.as_str() == wire)
    }

    /// The level of a wire name received from outside. A name this build does not know
    /// might be anything, so it blocks.
    pub fn level_of_wire(wire: &str) -> Level {
        Self::from_wire(wire).map_or(Level::Refused, Self::level)
    }

    /// True for reasons that make a request unsignable whatever else is true.
    pub const fn is_refusal(self) -> bool {
        matches!(self.level(), Level::Refused)
    }

    /// The codes the core adds for the signing policy itself rather than for the request.
    /// Fixture comparisons leave them out.
    pub const fn is_policy(self) -> bool {
        matches!(
            self,
            Self::ContractCall
                | Self::PersonalMessage
                | Self::TypedDataDisabled
                | Self::VerdictUnavailable
                | Self::SimulationFailed
                | Self::SimulationReverted
                | Self::DeltaMismatch
        )
    }
}

impl fmt::Display for ReasonCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::ReasonCode;

    // The native parsers refuse any caution the app may not raise, so these three must stay on
    // the list or a verdict the core blocks turns into "Can't sign right now".
    #[test]
    fn the_app_may_raise_the_intent_and_spender_cautions() {
        for code in [
            ReasonCode::SpenderIsEoa,
            ReasonCode::IntentChanged,
            ReasonCode::ImplementationChanged,
        ] {
            assert!(code.raised_by_app(), "{code} must be raised by the app");
        }
    }
}

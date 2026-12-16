//! The reason code registry as the app sees it. The variants mirror
//! [`vigil_core::reason::ReasonCode`] one to one; both conversions are exhaustive matches, so
//! a code added to or removed from the core stops this crate from compiling until it is
//! mirrored here.

use vigil_core::reason::ReasonCode as Core;

macro_rules! mirror {
    ($($variant:ident,)+) => {
        /// Extensible. The wire name of each variant is its snake_case form; levels and
        /// sources are in the registry of `vigil-core`. Unknown codes are treated as blocking.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, uniffi::Enum)]
        pub enum ReasonCode {
            $($variant,)+
        }

        impl From<Core> for ReasonCode {
            fn from(code: Core) -> Self {
                match code {
                    $(Core::$variant => Self::$variant,)+
                }
            }
        }

        impl From<ReasonCode> for Core {
            fn from(code: ReasonCode) -> Self {
                match code {
                    $(ReasonCode::$variant => Self::$variant,)+
                }
            }
        }

        #[cfg(test)]
        const MIRRORED: &[ReasonCode] = &[$(ReasonCode::$variant,)+];
    };
}

mirror! {
    EthSignUnsupported,
    BinaryMessage,
    HashShapedMessage,
    EmptyMessage,
    UnsupportedTypedData,
    TypedDataDisabled,
    DomainChainMismatch,
    DomainIncomplete,
    DomainUnexpectedField,
    ChainIdMismatch,
    UnknownChain,
    PreEip155,
    Eip7702NotAllowed,
    UnsupportedTransactionType,
    SafeDelegatecall,
    MalformedInput,
    InputTooLarge,
    InvalidUri,
    SchemeNotAllowed,
    RequestExpired,
    ReservedName,
    SafeRefundParams,
    VaultRequestExternal,
    SafeNotPaired,
    ReplacementAttempts,
    AccountReserved,
    NotVaultOwner,
    WalletNotListed,
    WatchOnly,
    SpenderIsEoa,
    HiddenTransfer,
    OrderNoPayment,
    OverlayDetected,
    ImplementationChanged,
    VerifyingContractLookalike,
    SafeAdminCall,
    DelayConfigChange,
    FeeAbsurd,
    GasLimitAbsurd,
    VaultWrongChain,
    NestedTooDeep,
    NonCanonicalCalldata,
    IntentMismatch,
    PhishingDomain,
    PhishingAddress,
    HackFlagRed,
    TooManyParties,
    Permit2NonceUnverified,
    UnlimitedApproval,
    FarExpiry,
    ApprovalForAll,
    NoSlippageProtection,
    RecipientNotSender,
    OffchainOrder,
    ContractSignature,
    IntentUnsure,
    IntentChanged,
    RiskIncomplete,
    UnverifiedContract,
    QrFunctionCall,
    UnknownCalldata,
    ContractCreation,
    UnknownVerifyingContract,
    Eip7702Delegation,
    Eip7702AnyChain,
    UnknownTokenOutflow,
    SpenderUnknown,
    SpenderYoung,
    UpgradeableContract,
    EnvOpcodeOnValuePath,
    HackFlagCaution,
    AddressLookalike,
    ClipboardMismatch,
    ControlCharacters,
    UrlInText,
    IdnDomain,
    TokenSymbolMismatch,
    RecipientNameChanged,
    RecipientIsContract,
    RecipientDelegated,
    SourcesDisagree,
    ReplacesPending,
    DappDomainUnconfirmed,
    ContractCall,
    PersonalMessage,
    DeltaMismatch,
    VerdictUnavailable,
    SimulationFailed,
    SimulationReverted,
    DelayBypass,
    VaultStateUnverified,
    GuardianTopupOverCap,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_core_code_is_mirrored_once_and_round_trips() {
        assert_eq!(MIRRORED.len(), Core::ALL.len());
        for (mirrored, core) in MIRRORED.iter().zip(Core::ALL) {
            assert_eq!(Core::from(*mirrored), *core);
            assert_eq!(ReasonCode::from(*core), *mirrored);
        }
    }
}

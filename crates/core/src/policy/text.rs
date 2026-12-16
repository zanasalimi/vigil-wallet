//! Fixed English sentences for the findings the policy adds itself. They state what is wrong
//! and carry no request data, so they are safe in any log or sheet.

use super::types::{ReasonCode, Severity, SummaryLine};
use crate::reason::Level;

pub(crate) fn line(reason: ReasonCode) -> SummaryLine {
    SummaryLine {
        severity: match reason.level() {
            Level::Caution => Severity::Caution,
            Level::Red | Level::Refused => Severity::Red,
        },
        reason: Some(reason),
        text: describe(reason).to_owned(),
    }
}

#[allow(
    clippy::too_many_lines,
    reason = "one sentence per registry code, kept together so none can be missed"
)]
const fn describe(reason: ReasonCode) -> &'static str {
    use ReasonCode as R;
    match reason {
        R::EthSignUnsupported => "Signing a bare hash with eth_sign is not supported",
        R::BinaryMessage => "The message is not readable text",
        R::HashShapedMessage => "The message looks like a hash, which could stand for anything",
        R::EmptyMessage => "The message is empty",
        R::UnsupportedTypedData => "Vigil does not know what this kind of request does",
        R::TypedDataDisabled => "Signing typed data is not available yet",
        R::DomainChainMismatch => "The request names a different network than the one you are on",
        R::DomainUnexpectedField => {
            "The request signs over network details it does not declare, or declares unusual ones"
        }
        R::DomainIncomplete => "The request does not say which network and contract it is for",
        R::ChainIdMismatch => "The transaction is for a different network than the one you are on",
        R::UnknownChain => "Vigil does not support this network",
        R::PreEip155 => "The transaction has no network ID, so it would be valid on every network",
        R::Eip7702NotAllowed => "This would let an unreviewed contract run as your account",
        R::UnsupportedTransactionType => "Vigil cannot read this kind of transaction",
        R::SafeDelegatecall => {
            "This Safe transaction runs outside code with full control of the Safe"
        }
        R::MalformedInput => "The request could not be read",
        R::InputTooLarge => "The request is too large to check",
        R::InvalidUri => "The link is not a valid connection request",
        R::SchemeNotAllowed => "The link type is not one Vigil opens",
        R::RequestExpired => "The request has expired",
        R::ReservedName => "The app uses a name reserved for Vigil",
        R::SafeRefundParams => "This Safe transaction would pay a relayer out of the vault",
        R::VaultRequestExternal => "A site cannot ask to sign for your vault",
        R::SafeNotPaired => "This Safe is not paired with this phone",
        R::ReplacementAttempts => "Too many guardian replacements were signed for this step",
        R::AccountReserved => "This account is kept for guarding and does not sign anything else",
        R::NotVaultOwner => "Only the vault's owner account can sign for this vault",
        R::WalletNotListed => "This wallet is not in your wallet list",
        R::WatchOnly => "This is a watch-only wallet, so Vigil can't sign for it",
        R::GuardianTopupOverCap => {
            "This is more than a guardian account needs. Funds sent there can't be moved back except as fees"
        }
        R::VaultWrongChain => {
            "The vault does not exist on this network, so funds sent there could be lost"
        }
        R::SpenderIsEoa => "The address being given access is a regular wallet, not a contract",
        R::HiddenTransfer => "A step inside this transaction sends your assets to someone else",
        R::OrderNoPayment => "This order gives away assets and pays you nothing",
        R::OverlayDetected => "Another app is drawing over this screen",
        R::ImplementationChanged => "The contract's code was swapped since it was checked",
        R::VerifyingContractLookalike => {
            "The contract named in the request imitates a well-known one"
        }
        R::Permit2NonceUnverified => {
            "This permit is not the one Permit2 would accept now, or Vigil could not check"
        }
        R::SafeAdminCall => "This changes who controls the Safe or how it is protected",
        R::DelayConfigChange => "This changes the waiting period that protects the vault",
        R::FeeAbsurd => "The fee is far higher than the network currently charges",
        R::GasLimitAbsurd => "The gas limit is higher than a block can hold",
        R::NestedTooDeep => "Calls are nested too deeply to show what they do",
        R::NonCanonicalCalldata => {
            "The request is encoded in a way only some older contracts accept"
        }
        R::IntentMismatch => "What this would do is not what you set out to do",
        R::PhishingDomain => "The site asking for this is on a list of phishing sites",
        R::PhishingAddress => "An address involved is on a list of scam addresses",
        R::HackFlagRed => "A contract involved shows signs of an attack in progress",
        R::TooManyParties => "This request names more addresses than Vigil can check",
        R::UnlimitedApproval => "The amount allowed is effectively unlimited",
        R::FarExpiry => "The permission lasts more than 30 days",
        R::ApprovalForAll => "This gives access to every item in a collection",
        R::NoSlippageProtection => "The swap accepts any price, however bad",
        R::RecipientNotSender => "The output of this swap goes to another address",
        R::OffchainOrder => "This signs a marketplace order that can be filled later",
        R::ContractSignature => {
            "This is a signature for a contract wallet to check, not one for an ordinary account"
        }
        R::IntentUnsure => "You said you are not sure what this does",
        R::IntentChanged => "You changed what you meant to do after a mismatch",
        R::RiskIncomplete => "Part of the check on this address could not be completed",
        R::UnverifiedContract => "The contract's source code has not been verified",
        R::QrFunctionCall => "The code asks for more than a plain payment",
        R::UnknownCalldata => "Vigil does not recognise what this call does",
        R::ContractCreation => "This deploys a new contract",
        R::UnknownVerifyingContract => "The request is addressed to a contract Vigil does not know",
        R::Eip7702Delegation => "This lets another contract's code run as your account",
        R::Eip7702AnyChain => "This permission is valid on every network",
        R::UnknownTokenOutflow => "The token is not on a list Vigil trusts",
        R::SpenderUnknown => "Vigil knows nothing about the address being given access",
        R::SpenderYoung => "The address being given access is very new",
        R::UpgradeableContract => "The contract's code can be changed by its owner",
        R::EnvOpcodeOnValuePath => {
            "The contract behaves differently depending on the block, which a check cannot see"
        }
        R::HackFlagCaution => "A contract involved shows unusual activity",
        R::AddressLookalike => "The address looks like one you used before but is different",
        R::ClipboardMismatch => "The address changed after it was copied",
        R::ControlCharacters => "The text contains invisible or text-reordering characters",
        R::UrlInText => "The text contains a link",
        R::IdnDomain => "The site name uses unusual characters that can imitate another site",
        R::TokenSymbolMismatch => "The token claims a name that belongs to a different token",
        R::RecipientNameChanged => "The name now points to a different address than before",
        R::RecipientIsContract => "The recipient is a contract, not a regular wallet",
        R::RecipientDelegated => "The recipient account runs delegated code",
        R::SourcesDisagree => "The network sources gave different answers",
        R::ReplacesPending => "This replaces a transaction that is still pending",
        R::DappDomainUnconfirmed => "The site could not be confirmed",
        R::ContractCall => "This calls a contract, so the check cannot vouch for what it does",
        R::PersonalMessage => "Signing a message can be used to prove it was you",
        R::DeltaMismatch => "The simulated changes are not exactly the amount being sent",
        R::VerdictUnavailable => "Vigil could not check this request",
        R::SimulationFailed => "The simulation could not be run",
        R::SimulationReverted => "The simulation says this transaction would fail",
        R::DelayBypass => "This moves vault funds without the waiting period",
        R::VaultStateUnverified => "The vault could not be checked against the chain",
    }
}

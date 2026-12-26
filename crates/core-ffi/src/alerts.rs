//! The signed flag feed and what one persona makes of it. Everything here is pure: the
//! envelope is verified against the installed trust anchor and the body is parsed by the core,
//! and matching only compares the records and the view it is given. A flag becomes an alert
//! here, on the phone, so the server never learns what a persona holds.

use std::str::FromStr;
use std::time::{SystemTime, UNIX_EPOCH};

use alloy_primitives::{Address, B256, U256};
use vigil_core::alerts as core;
use vigil_core::signed_response::{self as response, Binding};

use crate::guard::guarded;
use crate::{MAX_ENVELOPE_LEN, TRUST_ANCHOR, VerifyError};

/// Most entries read from any list the app passes in. They bound the work of a call; the app's
/// own limits are far below them.
const MAX_VIEW_ENTRIES: usize = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FlagKind {
    ProxyUpgrade,
    OwnershipChange,
    TransferBurst,
    HackedList,
    VaultTxQueued,
    VaultConfigChange,
    VaultNoExpiry,
    /// A kind this build does not know.
    Unknown,
}

impl From<core::FlagKind> for FlagKind {
    fn from(kind: core::FlagKind) -> Self {
        match kind {
            core::FlagKind::ProxyUpgrade => Self::ProxyUpgrade,
            core::FlagKind::OwnershipChange => Self::OwnershipChange,
            core::FlagKind::TransferBurst => Self::TransferBurst,
            core::FlagKind::HackedList => Self::HackedList,
            core::FlagKind::VaultTxQueued => Self::VaultTxQueued,
            core::FlagKind::VaultConfigChange => Self::VaultConfigChange,
            core::FlagKind::VaultNoExpiry => Self::VaultNoExpiry,
            core::FlagKind::Unknown => Self::Unknown,
        }
    }
}

impl From<FlagKind> for core::FlagKind {
    fn from(kind: FlagKind) -> Self {
        match kind {
            FlagKind::ProxyUpgrade => Self::ProxyUpgrade,
            FlagKind::OwnershipChange => Self::OwnershipChange,
            FlagKind::TransferBurst => Self::TransferBurst,
            FlagKind::HackedList => Self::HackedList,
            FlagKind::VaultTxQueued => Self::VaultTxQueued,
            FlagKind::VaultConfigChange => Self::VaultConfigChange,
            FlagKind::VaultNoExpiry => Self::VaultNoExpiry,
            FlagKind::Unknown => Self::Unknown,
        }
    }
}

/// The level of a flag, and of the alert made from it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FlagSeverity {
    Caution,
    Red,
}

impl From<core::FlagSeverity> for FlagSeverity {
    fn from(severity: core::FlagSeverity) -> Self {
        match severity {
            core::FlagSeverity::Caution => Self::Caution,
            core::FlagSeverity::Red => Self::Red,
        }
    }
}

impl From<FlagSeverity> for core::FlagSeverity {
    fn from(severity: FlagSeverity) -> Self {
        match severity {
            FlagSeverity::Caution => Self::Caution,
            FlagSeverity::Red => Self::Red,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum VaultChange {
    DelayCooldownSet,
    DelayExpirationSet,
    DelayNonceSet,
    DelayModuleEnabled,
    DelayModuleDisabled,
    DelayOwnerChanged,
    SafeOwnerAdded,
    SafeOwnerRemoved,
    SafeThresholdChanged,
    SafeModuleEnabled,
    SafeModuleDisabled,
    SafeGuardChanged,
    SafeFallbackChanged,
    /// A change this build does not know; read as the worst case.
    Unknown,
}

impl From<core::VaultChange> for VaultChange {
    fn from(change: core::VaultChange) -> Self {
        match change {
            core::VaultChange::DelayCooldownSet => Self::DelayCooldownSet,
            core::VaultChange::DelayExpirationSet => Self::DelayExpirationSet,
            core::VaultChange::DelayNonceSet => Self::DelayNonceSet,
            core::VaultChange::DelayModuleEnabled => Self::DelayModuleEnabled,
            core::VaultChange::DelayModuleDisabled => Self::DelayModuleDisabled,
            core::VaultChange::DelayOwnerChanged => Self::DelayOwnerChanged,
            core::VaultChange::SafeOwnerAdded => Self::SafeOwnerAdded,
            core::VaultChange::SafeOwnerRemoved => Self::SafeOwnerRemoved,
            core::VaultChange::SafeThresholdChanged => Self::SafeThresholdChanged,
            core::VaultChange::SafeModuleEnabled => Self::SafeModuleEnabled,
            core::VaultChange::SafeModuleDisabled => Self::SafeModuleDisabled,
            core::VaultChange::SafeGuardChanged => Self::SafeGuardChanged,
            core::VaultChange::SafeFallbackChanged => Self::SafeFallbackChanged,
            core::VaultChange::Unknown => Self::Unknown,
        }
    }
}

impl From<VaultChange> for core::VaultChange {
    fn from(change: VaultChange) -> Self {
        match change {
            VaultChange::DelayCooldownSet => Self::DelayCooldownSet,
            VaultChange::DelayExpirationSet => Self::DelayExpirationSet,
            VaultChange::DelayNonceSet => Self::DelayNonceSet,
            VaultChange::DelayModuleEnabled => Self::DelayModuleEnabled,
            VaultChange::DelayModuleDisabled => Self::DelayModuleDisabled,
            VaultChange::DelayOwnerChanged => Self::DelayOwnerChanged,
            VaultChange::SafeOwnerAdded => Self::SafeOwnerAdded,
            VaultChange::SafeOwnerRemoved => Self::SafeOwnerRemoved,
            VaultChange::SafeThresholdChanged => Self::SafeThresholdChanged,
            VaultChange::SafeModuleEnabled => Self::SafeModuleEnabled,
            VaultChange::SafeModuleDisabled => Self::SafeModuleDisabled,
            VaultChange::SafeGuardChanged => Self::SafeGuardChanged,
            VaultChange::SafeFallbackChanged => Self::SafeFallbackChanged,
            VaultChange::Unknown => Self::Unknown,
        }
    }
}

/// What the server says about a flag. Advisory: read the chain before showing a number, and
/// never show text from it. Addresses are EIP-55, amounts and nonces decimal strings.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum FlagFacts {
    /// An unknown kind, or facts that did not fit the kind.
    Unspecified,
    HackedList {
        reference: String,
    },
    TransferBurst {
        victims: u32,
        window_seconds: u64,
        recipients: u32,
    },
    ProxyUpgrade {
        previous_implementation: Option<String>,
        new_implementation: Option<String>,
    },
    OwnershipChange {
        previous_owner: String,
        new_owner: String,
    },
    VaultTxQueued {
        delay_module: String,
        queue_nonce: String,
        /// Unix seconds.
        queued_at: String,
        /// The Delay's stored hash, 64 lowercase hex digits.
        tx_hash: String,
        to: String,
        value: String,
        /// 0 call, 1 delegate call.
        operation: u8,
    },
    VaultConfigChange {
        delay_module: String,
        change: VaultChange,
        value: Option<String>,
    },
    VaultNoExpiry {
        delay_module: String,
    },
}

fn checksum(address: &Address) -> String {
    address.to_checksum(None)
}

impl From<&core::FlagFacts> for FlagFacts {
    fn from(facts: &core::FlagFacts) -> Self {
        match facts {
            core::FlagFacts::Unspecified => Self::Unspecified,
            core::FlagFacts::HackedList { reference } => Self::HackedList {
                reference: reference.clone(),
            },
            core::FlagFacts::TransferBurst {
                victims,
                window_seconds,
                recipients,
            } => Self::TransferBurst {
                victims: *victims,
                window_seconds: *window_seconds,
                recipients: *recipients,
            },
            core::FlagFacts::ProxyUpgrade {
                previous_implementation,
                new_implementation,
            } => Self::ProxyUpgrade {
                previous_implementation: previous_implementation.as_ref().map(checksum),
                new_implementation: new_implementation.as_ref().map(checksum),
            },
            core::FlagFacts::OwnershipChange {
                previous_owner,
                new_owner,
            } => Self::OwnershipChange {
                previous_owner: checksum(previous_owner),
                new_owner: checksum(new_owner),
            },
            core::FlagFacts::VaultTxQueued {
                delay_module,
                queue_nonce,
                queued_at,
                tx_hash,
                to,
                value,
                operation,
            } => Self::VaultTxQueued {
                delay_module: checksum(delay_module),
                queue_nonce: queue_nonce.to_string(),
                queued_at: queued_at.to_string(),
                tx_hash: alloy_primitives::hex::encode(tx_hash),
                to: checksum(to),
                value: value.to_string(),
                operation: *operation,
            },
            core::FlagFacts::VaultConfigChange {
                delay_module,
                change,
                value,
            } => Self::VaultConfigChange {
                delay_module: checksum(delay_module),
                change: (*change).into(),
                value: value.clone(),
            },
            core::FlagFacts::VaultNoExpiry { delay_module } => Self::VaultNoExpiry {
                delay_module: checksum(delay_module),
            },
        }
    }
}

fn address(text: &str) -> Option<Address> {
    (text.len() == 42).then(|| Address::from_str(text).ok())?
}

fn optional_address(text: &Option<String>) -> Option<Option<Address>> {
    match text {
        None => Some(None),
        Some(text) => address(text).map(Some),
    }
}

fn decimal_u256(text: &str) -> Option<U256> {
    let plain = !text.is_empty()
        && text.len() <= 78
        && text.bytes().all(|byte| byte.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    plain.then(|| U256::from_str_radix(text, 10).ok())?
}

/// Records come back from the app's own cache, so a mismatch is a bug, not an attack; the facts
/// of such a record read as unspecified rather than failing the whole batch.
fn facts_to_core(facts: &FlagFacts) -> core::FlagFacts {
    let parsed = match facts {
        FlagFacts::Unspecified => Some(core::FlagFacts::Unspecified),
        FlagFacts::HackedList { reference } => Some(core::FlagFacts::HackedList {
            reference: reference.clone(),
        }),
        FlagFacts::TransferBurst {
            victims,
            window_seconds,
            recipients,
        } => Some(core::FlagFacts::TransferBurst {
            victims: *victims,
            window_seconds: *window_seconds,
            recipients: *recipients,
        }),
        FlagFacts::ProxyUpgrade {
            previous_implementation,
            new_implementation,
        } => (|| {
            Some(core::FlagFacts::ProxyUpgrade {
                previous_implementation: optional_address(previous_implementation)?,
                new_implementation: optional_address(new_implementation)?,
            })
        })(),
        FlagFacts::OwnershipChange {
            previous_owner,
            new_owner,
        } => (|| {
            Some(core::FlagFacts::OwnershipChange {
                previous_owner: address(previous_owner)?,
                new_owner: address(new_owner)?,
            })
        })(),
        FlagFacts::VaultTxQueued {
            delay_module,
            queue_nonce,
            queued_at,
            tx_hash,
            to,
            value,
            operation,
        } => (|| {
            Some(core::FlagFacts::VaultTxQueued {
                delay_module: address(delay_module)?,
                queue_nonce: decimal_u256(queue_nonce)?,
                queued_at: queued_at.parse().ok()?,
                tx_hash: B256::from_str(tx_hash).ok()?,
                to: address(to)?,
                value: decimal_u256(value)?,
                operation: *operation,
            })
        })(),
        FlagFacts::VaultConfigChange {
            delay_module,
            change,
            value,
        } => (|| {
            Some(core::FlagFacts::VaultConfigChange {
                delay_module: address(delay_module)?,
                change: (*change).into(),
                value: value.clone(),
            })
        })(),
        FlagFacts::VaultNoExpiry { delay_module } => (|| {
            Some(core::FlagFacts::VaultNoExpiry {
                delay_module: address(delay_module)?,
            })
        })(),
    };
    parsed.unwrap_or(core::FlagFacts::Unspecified)
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FlagRecord {
    /// Decimal; increases along the feed.
    pub id: String,
    pub chain_id: String,
    /// EIP-55.
    pub address: String,
    pub kind: FlagKind,
    pub severity: FlagSeverity,
    pub block_number: String,
    /// `YYYY-MM-DDTHH:MM:SSZ`.
    pub published_at: String,
    pub facts: FlagFacts,
}

impl From<&core::Flag> for FlagRecord {
    fn from(flag: &core::Flag) -> Self {
        Self {
            id: flag.id.to_string(),
            chain_id: flag.chain_id.to_string(),
            address: checksum(&flag.address),
            kind: flag.kind.into(),
            severity: flag.severity.into(),
            block_number: flag.block_number.to_string(),
            published_at: flag.published_at.clone(),
            facts: (&flag.facts).into(),
        }
    }
}

impl FlagRecord {
    fn to_core(&self) -> Option<core::Flag> {
        Some(core::Flag {
            id: self.id.parse().ok()?,
            chain_id: self.chain_id.parse().ok()?,
            address: address(&self.address)?,
            kind: self.kind.into(),
            severity: self.severity.into(),
            block_number: self.block_number.parse().ok()?,
            published_at: self.published_at.clone(),
            facts: facts_to_core(&self.facts),
        })
    }
}

/// How far the watcher has read on one chain.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WatcherHead {
    pub chain_id: String,
    pub block_number: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FlagPage {
    /// At most 500, with strictly increasing ids.
    pub flags: Vec<FlagRecord>,
    /// The cursor for the next request.
    pub next: String,
    pub has_more: bool,
    pub watcher_head: Vec<WatcherHead>,
}

impl From<core::FlagPage> for FlagPage {
    fn from(page: core::FlagPage) -> Self {
        Self {
            flags: page.flags.iter().map(FlagRecord::from).collect(),
            next: page.next,
            has_more: page.has_more,
            watcher_head: page
                .watcher_head
                .iter()
                .map(|head| WatcherHead {
                    chain_id: head.chain_id.to_string(),
                    block_number: head.block_number.to_string(),
                })
                .collect(),
        }
    }
}

/// Verifies a `GET /v1/flags` envelope against the installed trust anchor, chain-independent,
/// and parses its body.
pub(crate) fn verified_page(
    envelope: &[u8],
    request_hash: &[u8],
) -> Result<core::FlagPage, VerifyError> {
    if envelope.len() > MAX_ENVELOPE_LEN || request_hash.len() != 32 {
        return Err(VerifyError::Malformed);
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| VerifyError::Internal)?
        .as_secs();
    let anchor = TRUST_ANCHOR.read().map_err(|_| VerifyError::Internal)?;
    let anchor = anchor.as_ref().ok_or(VerifyError::NoTrustAnchor)?;
    let verified = response::verify(
        envelope,
        request_hash,
        &Binding::ChainIndependent,
        anchor,
        now,
    )?;
    core::parse_flags_body(&verified.body).map_err(|_| VerifyError::Malformed)
}

/// Verifies the envelope of a flag page and parses its body strictly. An unknown kind becomes
/// `FlagKind::Unknown` and an unknown severity `Red`; anything that is not a page is `Malformed`.
#[uniffi::export]
pub fn parse_flags(envelope: Vec<u8>, request_hash: Vec<u8>) -> Result<FlagPage, VerifyError> {
    guarded(move || verified_page(&envelope, &request_hash).map(FlagPage::from))
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ApprovalRef {
    pub chain_id: String,
    /// The contract the persona approved.
    pub spender: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TokenRef {
    pub chain_id: String,
    pub token: String,
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WatchedVault {
    pub chain_id: String,
    pub safe: String,
    pub delay: String,
}

/// What one persona is exposed to. Entries that are not a chain id and an address are ignored.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct WatchView {
    pub approvals: Vec<ApprovalRef>,
    pub tokens: Vec<TokenRef>,
    pub vaults: Vec<WatchedVault>,
}

/// A cancel this persona or its guardian made, so the nonce flag it causes is not an attack.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct OwnCancel {
    pub chain_id: String,
    pub delay: String,
    /// The `txNonce` the cancel moved the Delay to.
    pub nonce: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AlertKind {
    ContractHacked,
    ContractUpgraded,
    ContractOwnerChanged,
    VaultWithdrawalQueued,
    VaultConfigChanged,
    UnlimitedApproval,
}

impl From<core::AlertKind> for AlertKind {
    fn from(kind: core::AlertKind) -> Self {
        match kind {
            core::AlertKind::ContractHacked => Self::ContractHacked,
            core::AlertKind::ContractUpgraded => Self::ContractUpgraded,
            core::AlertKind::ContractOwnerChanged => Self::ContractOwnerChanged,
            core::AlertKind::VaultWithdrawalQueued => Self::VaultWithdrawalQueued,
            core::AlertKind::VaultConfigChanged => Self::VaultConfigChanged,
            core::AlertKind::UnlimitedApproval => Self::UnlimitedApproval,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum AlertRole {
    Spender,
    Token,
    Vault,
}

impl From<core::AlertRole> for AlertRole {
    fn from(role: core::AlertRole) -> Self {
        match role {
            core::AlertRole::Spender => Self::Spender,
            core::AlertRole::Token => Self::Token,
            core::AlertRole::Vault => Self::Vault,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct AlertDraft {
    /// `kind | chain id | address | nonce or empty`, lower case.
    pub key: String,
    pub kind: AlertKind,
    pub level: FlagSeverity,
    pub chain_id: String,
    /// EIP-55.
    pub address: String,
    /// EIP-55. The token of an `UnlimitedApproval`; `None` for every alert from a flag.
    pub token: Option<String>,
    pub role: AlertRole,
    /// Tells two alerts of one kind on one address apart.
    pub nonce: Option<String>,
    /// The newest flag merged into this draft.
    pub flag_id: String,
    pub block_number: String,
    pub facts: FlagFacts,
    /// How many flags of this batch merged into it.
    pub count: u32,
}

impl From<&core::AlertDraft> for AlertDraft {
    fn from(draft: &core::AlertDraft) -> Self {
        Self {
            key: draft.key.clone(),
            kind: draft.kind.into(),
            level: draft.level.into(),
            chain_id: draft.chain_id.to_string(),
            address: checksum(&draft.address),
            token: draft.token.as_ref().map(checksum),
            role: draft.role.into(),
            nonce: draft.nonce.clone(),
            flag_id: draft.flag_id.to_string(),
            block_number: draft.block_number.to_string(),
            facts: (&draft.facts).into(),
            count: draft.count,
        }
    }
}

fn chain_address(chain_id: &str, text: &str) -> Option<core::ChainAddress> {
    Some(core::ChainAddress {
        chain_id: chain_id.parse().ok()?,
        address: address(text)?,
    })
}

impl WatchView {
    fn to_core(&self) -> core::WatchView {
        core::WatchView {
            spenders: self
                .approvals
                .iter()
                .take(MAX_VIEW_ENTRIES)
                .filter_map(|entry| chain_address(&entry.chain_id, &entry.spender))
                .collect(),
            tokens: self
                .tokens
                .iter()
                .take(MAX_VIEW_ENTRIES)
                .filter_map(|entry| chain_address(&entry.chain_id, &entry.token))
                .collect(),
            vaults: self
                .vaults
                .iter()
                .take(MAX_VIEW_ENTRIES)
                .filter_map(|vault| {
                    Some(core::WatchedVault {
                        chain_id: vault.chain_id.parse().ok()?,
                        safe: address(&vault.safe)?,
                        delay: address(&vault.delay)?,
                    })
                })
                .collect(),
        }
    }
}

fn own_cancels_to_core(cancels: &[OwnCancel]) -> Vec<core::OwnCancel> {
    cancels
        .iter()
        .take(MAX_VIEW_ENTRIES)
        .filter_map(|cancel| {
            Some(core::OwnCancel {
                chain_id: cancel.chain_id.parse().ok()?,
                delay: address(&cancel.delay)?,
                nonce: decimal_u256(&cancel.nonce)?,
            })
        })
        .collect()
}

/// The matcher failed. The caller treats it as alerts it could not compute, never as none.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error, uniffi::Error)]
pub enum AlertError {
    #[error("internal error")]
    Internal,
}

/// Alerts for the flags that concern `view`: a flag counts only when its chain and address equal
/// one of the view's spenders, held tokens or vaults, whatever the case of the address. A flag
/// for a vault that is not in `view.vaults` never produces a draft. Repeats of one alert key
/// merge, and a Caution that comes back Red is Red. `own_cancels` are cancels this persona or
/// its guardian made; the nonce flag one causes is not reported.
///
/// Pure and deterministic. At most 500 flags and 10,000 entries per list are read.
#[uniffi::export]
pub fn match_flags(
    flags: Vec<FlagRecord>,
    view: WatchView,
    own_cancels: Vec<OwnCancel>,
) -> Result<Vec<AlertDraft>, AlertError> {
    guarded(|| {
        let flags: Vec<core::Flag> = flags
            .iter()
            .take(core::MAX_FLAGS)
            .filter_map(FlagRecord::to_core)
            .collect();
        Ok(
            core::match_flags(&flags, &view.to_core(), &own_cancels_to_core(&own_cancels))
                .iter()
                .map(AlertDraft::from)
                .collect(),
        )
    })
}

/// One ERC-20 allowance from the persona's stored approval scan. Amounts and block numbers are
/// decimal strings, as the scan stores them.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Allowance {
    pub chain_id: String,
    pub token: String,
    pub spender: String,
    pub amount: String,
    pub block_number: String,
}

impl Allowance {
    fn to_core(&self) -> Option<core::Allowance> {
        Some(core::Allowance {
            chain_id: self.chain_id.parse().ok()?,
            token: address(&self.token)?,
            spender: address(&self.spender)?,
            amount: decimal_u256(&self.amount)?,
            block_number: self.block_number.parse().ok()?,
        })
    }
}

fn allowances_to_core(allowances: &[Allowance]) -> Vec<core::Allowance> {
    allowances
        .iter()
        .take(MAX_VIEW_ENTRIES)
        .filter_map(Allowance::to_core)
        .collect()
}

/// Alerts for the unlimited ERC-20 approvals in `current` that `previous` did not already hold
/// as unlimited, one per chain, token and spender. Pass the persona's ERC-20 rows only, the
/// stored scan as `previous` (`None` before its first scan) and the merged new one as
/// `current`. Entries that are not a chain id, two addresses, an amount and a block are ignored.
///
/// Pure and local: every persona runs it on its own scans and nothing is sent anywhere.
#[uniffi::export]
pub fn new_unlimited_approvals(
    previous: Option<Vec<Allowance>>,
    current: Vec<Allowance>,
) -> Result<Vec<AlertDraft>, AlertError> {
    guarded(|| {
        let previous = previous.as_deref().map(allowances_to_core);
        Ok(
            core::new_unlimited_approvals(previous.as_deref(), &allowances_to_core(&current))
                .iter()
                .map(AlertDraft::from)
                .collect(),
        )
    })
}

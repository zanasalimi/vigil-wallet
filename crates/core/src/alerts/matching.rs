//! Matches verified flags against what one persona is exposed to.
//!
//! The server never learns the view, so a flag becomes an alert only here, on the phone, and
//! only for the open persona. Everything is pure and deterministic: the same flags and view give
//! the same drafts in the same order.

use std::collections::{BTreeMap, BTreeSet};

use alloy_primitives::{Address, U256};

use super::flags::{Flag, FlagFacts, FlagKind, FlagSeverity, VaultChange};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AlertKind {
    ContractHacked,
    ContractUpgraded,
    ContractOwnerChanged,
    VaultWithdrawalQueued,
    VaultConfigChanged,
    /// Found on the phone by comparing approval scans, never from a flag.
    UnlimitedApproval,
}

impl AlertKind {
    #[must_use]
    pub const fn wire_name(self) -> &'static str {
        match self {
            Self::ContractHacked => "contract_hacked",
            Self::ContractUpgraded => "contract_upgraded",
            Self::ContractOwnerChanged => "contract_owner_changed",
            Self::VaultWithdrawalQueued => "vault_withdrawal_queued",
            Self::VaultConfigChanged => "vault_config_changed",
            Self::UnlimitedApproval => "unlimited_approval",
        }
    }
}

/// Why a flag concerns this persona.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AlertRole {
    /// The persona approved this contract.
    Spender,
    /// The persona holds this token.
    Token,
    /// The persona owns this Safe.
    Vault,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ChainAddress {
    pub chain_id: u64,
    pub address: Address,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WatchedVault {
    pub chain_id: u64,
    pub safe: Address,
    pub delay: Address,
}

/// What one persona is exposed to: the contracts it approved, the tokens it holds and the vaults
/// it owns.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WatchView {
    pub spenders: Vec<ChainAddress>,
    pub tokens: Vec<ChainAddress>,
    pub vaults: Vec<WatchedVault>,
}

/// A cancel this persona or its guardian made. The Delay's nonce flag it causes is expected and
/// must not read as an attack on the vault.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OwnCancel {
    pub chain_id: u64,
    pub delay: Address,
    /// The `txNonce` the cancel moved the Delay to.
    pub nonce: U256,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AlertDraft {
    /// `kind | chain id | address | nonce or empty`, lower case.
    pub key: String,
    pub kind: AlertKind,
    pub level: FlagSeverity,
    pub chain_id: u64,
    pub address: Address,
    /// The token an approval alert is about; `None` for every alert that comes from a flag.
    pub token: Option<Address>,
    pub role: AlertRole,
    /// Tells two alerts of one kind on one address apart.
    pub nonce: Option<String>,
    /// The newest flag merged into this draft.
    pub flag_id: u64,
    pub block_number: u64,
    pub facts: FlagFacts,
    /// Flags of this batch that merged into the draft.
    pub count: u32,
}

fn alert_key(kind: AlertKind, chain_id: u64, address: Address, nonce: Option<&str>) -> String {
    let address = format!("{address:#x}");
    format!(
        "{}|{chain_id}|{address}|{}",
        kind.wire_name(),
        nonce.unwrap_or_default()
    )
}

fn concerns(list: &[ChainAddress], flag: &Flag) -> bool {
    list.iter()
        .any(|entry| entry.chain_id == flag.chain_id && entry.address == flag.address)
}

fn is_own_cancel(flag: &Flag, vault: &WatchedVault, own: &[OwnCancel]) -> bool {
    let FlagFacts::VaultConfigChange {
        change: VaultChange::DelayNonceSet,
        value: Some(value),
        ..
    } = &flag.facts
    else {
        return false;
    };
    let Ok(moved_to) = U256::from_str_radix(value, 10) else {
        return false;
    };
    own.iter().any(|cancel| {
        cancel.chain_id == flag.chain_id && cancel.delay == vault.delay && cancel.nonce == moved_to
    })
}

/// A flag never lowers an alert below what its kind means, and a server that marks a Caution
/// kind Red raises it.
fn level(base: FlagSeverity, flag: &Flag) -> FlagSeverity {
    base.max(flag.severity)
}

fn draft(
    flag: &Flag,
    kind: AlertKind,
    level: FlagSeverity,
    role: AlertRole,
    nonce: Option<String>,
) -> AlertDraft {
    AlertDraft {
        key: alert_key(kind, flag.chain_id, flag.address, nonce.as_deref()),
        kind,
        level,
        chain_id: flag.chain_id,
        address: flag.address,
        token: None,
        role,
        nonce,
        flag_id: flag.id,
        block_number: flag.block_number,
        facts: flag.facts.clone(),
        count: 1,
    }
}

fn match_contract(flag: &Flag, view: &WatchView) -> Option<AlertDraft> {
    let role = if concerns(&view.spenders, flag) {
        AlertRole::Spender
    } else if concerns(&view.tokens, flag) {
        AlertRole::Token
    } else {
        return None;
    };
    let (kind, base) = match flag.kind {
        // A burst names the contract that pulled the funds. A token that merely held the balances
        // is not the culprit, and calling it hacked would alarm every holder of it.
        FlagKind::TransferBurst if role == AlertRole::Token => return None,
        FlagKind::HackedList | FlagKind::TransferBurst => {
            (AlertKind::ContractHacked, FlagSeverity::Red)
        }
        FlagKind::ProxyUpgrade => (AlertKind::ContractUpgraded, FlagSeverity::Caution),
        FlagKind::OwnershipChange => (AlertKind::ContractOwnerChanged, FlagSeverity::Caution),
        _ => return None,
    };
    Some(draft(flag, kind, level(base, flag), role, None))
}

fn match_vault(flag: &Flag, view: &WatchView, own: &[OwnCancel]) -> Option<AlertDraft> {
    let vault = view
        .vaults
        .iter()
        .find(|vault| vault.chain_id == flag.chain_id && vault.safe == flag.address)?;
    let id = flag.id.to_string();
    let vault_draft = |kind, level, nonce| draft(flag, kind, level, AlertRole::Vault, Some(nonce));
    match (&flag.kind, &flag.facts) {
        (FlagKind::VaultTxQueued, facts) => {
            let nonce = match facts {
                FlagFacts::VaultTxQueued { queue_nonce, .. } => queue_nonce.to_string(),
                _ => id,
            };
            Some(vault_draft(
                AlertKind::VaultWithdrawalQueued,
                FlagSeverity::Red,
                nonce,
            ))
        }
        (FlagKind::VaultConfigChange, facts) => {
            if is_own_cancel(flag, vault, own) {
                return None;
            }
            let (change, value) = match facts {
                FlagFacts::VaultConfigChange { change, value, .. } => (*change, value.as_deref()),
                _ => (VaultChange::Unknown, None),
            };
            Some(match change {
                // A cancel moves the Delay's nonce, and only the guardian's canceller can do it
                // that way, so a cancel this phone did not record is worth a note, not an alarm.
                VaultChange::DelayNonceSet => vault_draft(
                    AlertKind::VaultConfigChanged,
                    FlagSeverity::Caution,
                    format!("{}:{}", change.wire_name(), value.unwrap_or_default()),
                ),
                VaultChange::Unknown => {
                    vault_draft(AlertKind::VaultConfigChanged, FlagSeverity::Red, id)
                }
                _ => vault_draft(
                    AlertKind::VaultConfigChanged,
                    FlagSeverity::Red,
                    change.wire_name().to_owned(),
                ),
            })
        }
        (FlagKind::VaultNoExpiry, _) => Some(vault_draft(
            AlertKind::VaultConfigChanged,
            FlagSeverity::Caution,
            "no_expiry".to_owned(),
        )),
        // A kind this build does not know, on this persona's own vault, reads as the worst case.
        (FlagKind::Unknown, _) => Some(vault_draft(
            AlertKind::VaultConfigChanged,
            FlagSeverity::Red,
            "unknown".to_owned(),
        )),
        _ => None,
    }
}

/// Alerts for the flags that concern `view`, one per alert key, in the order each key first
/// appears. Repeats of a key inside the batch merge: the count grows, the newest flag's id,
/// block and facts are kept, and a Caution that comes back Red becomes Red in place.
#[must_use]
pub fn match_flags(flags: &[Flag], view: &WatchView, own_cancels: &[OwnCancel]) -> Vec<AlertDraft> {
    let mut drafts: Vec<AlertDraft> = Vec::new();
    for flag in flags {
        let Some(found) =
            match_contract(flag, view).or_else(|| match_vault(flag, view, own_cancels))
        else {
            continue;
        };
        match drafts.iter_mut().find(|existing| existing.key == found.key) {
            None => drafts.push(found),
            Some(existing) => {
                existing.level = existing.level.max(found.level);
                existing.count = existing.count.saturating_add(1);
                existing.flag_id = found.flag_id;
                existing.block_number = found.block_number;
                existing.facts = found.facts;
            }
        }
    }
    drafts
}

/// One ERC-20 allowance from a persona's approval scan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Allowance {
    pub chain_id: u64,
    pub token: Address,
    pub spender: Address,
    pub amount: U256,
    pub block_number: u64,
}

/// Alerts for the unlimited ERC-20 approvals in `current` that `previous` did not already hold
/// as unlimited, one per chain, token and spender, in key order. A revoke, a limited amount or a
/// grant that stays unlimited raises nothing; a grant raised from a limit or given again after a
/// revoke is new. `previous` is `None` before a wallet's first scan, whose grants are its
/// starting point and not news. "Unlimited" is the line the wallet offers to narrow at.
///
/// The persona's own scans are the only input, so every persona runs the same comparison on its
/// own data and nothing leaves the phone.
#[must_use]
pub fn new_unlimited_approvals(
    previous: Option<&[Allowance]>,
    current: &[Allowance],
) -> Vec<AlertDraft> {
    let Some(previous) = previous else {
        return Vec::new();
    };
    let unlimited = |grant: &Allowance| {
        crate::grants::is_broad_grant(grant.chain_id, grant.token, grant.amount)
    };
    let held: BTreeSet<(u64, Address, Address)> = previous
        .iter()
        .filter(|grant| unlimited(grant))
        .map(|grant| (grant.chain_id, grant.token, grant.spender))
        .collect();
    let mut drafts: BTreeMap<String, AlertDraft> = BTreeMap::new();
    for grant in current.iter().filter(|grant| unlimited(grant)) {
        if held.contains(&(grant.chain_id, grant.token, grant.spender)) {
            continue;
        }
        let token = format!("{:#x}", grant.token);
        let key = alert_key(
            AlertKind::UnlimitedApproval,
            grant.chain_id,
            grant.spender,
            Some(&token),
        );
        let newest = drafts
            .get(&key)
            .is_none_or(|known| known.block_number < grant.block_number);
        if newest {
            drafts.insert(
                key.clone(),
                AlertDraft {
                    key,
                    kind: AlertKind::UnlimitedApproval,
                    level: FlagSeverity::Caution,
                    chain_id: grant.chain_id,
                    address: grant.spender,
                    token: Some(grant.token),
                    role: AlertRole::Spender,
                    nonce: Some(token),
                    flag_id: 0,
                    block_number: grant.block_number,
                    facts: FlagFacts::Unspecified,
                    count: 1,
                },
            );
        }
    }
    drafts.into_values().collect()
}

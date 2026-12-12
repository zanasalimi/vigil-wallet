//! Limits how often flags may wake every device.
//!
//! Vault flags are real events, but anyone can deploy a vault of their own and queue
//! withdrawals on it as often as they like. Ownership and upgrade flags are worse: any contract
//! can emit them. Each would otherwise be one more wake for every install, and the platforms
//! throttle an app that is woken too often without showing anything. The flags themselves are
//! never held back: they stay in the feed, which the app reads on start and in the foreground.
//! Only the push is rationed, and a refused flag leaves a deferred wake behind so it is still
//! announced once the window frees.

use std::collections::{HashMap, VecDeque};

use alloy_primitives::Address;

use crate::types::{ChainId, FlagKind, HOURLY_SECS};

/// Wakes one vault may cause in a window.
pub const PER_VAULT: usize = 3;
/// Wakes all vaults of one chain may cause in a window.
pub const PER_CHAIN: usize = 30;
/// Wakes that ownership and upgrade flags of one chain may cause in a window. They have their
/// own allowance so that noise from arbitrary contracts cannot use up the vault one.
pub const PER_CHAIN_OPEN: usize = 12;
/// Vaults tracked at once. Beyond this the vault with the oldest wake is forgotten, which only
/// ever lets it wake again sooner, so the table cannot be grown without bound by new addresses.
const MAX_TRACKED_VAULTS: usize = 4_096;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Class {
    Vault,
    /// Flags any contract can raise.
    Open,
}

fn class_of(kind: FlagKind) -> Option<Class> {
    match kind {
        FlagKind::VaultTxQueued | FlagKind::VaultConfigChange | FlagKind::VaultNoExpiry => {
            Some(Class::Vault)
        }
        FlagKind::ProxyUpgrade | FlagKind::OwnershipChange => Some(Class::Open),
        FlagKind::TransferBurst | FlagKind::HackedList => None,
    }
}

fn chain_limit(class: Class) -> usize {
    match class {
        Class::Vault => PER_CHAIN,
        Class::Open => PER_CHAIN_OPEN,
    }
}

#[derive(Debug, Default)]
pub struct VaultWakeCap {
    vaults: HashMap<(ChainId, Address), VecDeque<u64>>,
    chains: HashMap<(ChainId, Class), VecDeque<u64>>,
    /// Earliest time at which a refused flag's wake may be sent, per chain and class.
    deferred: HashMap<(ChainId, Class), u64>,
}

fn fresh(times: &mut VecDeque<u64>, now: u64) {
    while times
        .front()
        .is_some_and(|at| now.saturating_sub(*at) >= HOURLY_SECS)
    {
        times.pop_front();
    }
}

impl VaultWakeCap {
    /// Whether a flag of `kind` on `address` may cause a wake at `now` (Unix seconds). Flags
    /// that cannot be raised by an arbitrary contract always may. A refused flag is not counted,
    /// so a vault that has used its share is not held back longer by trying again, but it
    /// schedules one wake for when the window frees (see `release_deferred`).
    pub fn admit(&mut self, chain_id: ChainId, address: Address, kind: FlagKind, now: u64) -> bool {
        let Some(class) = class_of(kind) else {
            return true;
        };
        let mut frees_at = None;
        {
            let chain = self.chains.entry((chain_id, class)).or_default();
            fresh(chain, now);
            if chain.len() >= chain_limit(class) {
                frees_at = chain.front().map(|at| at.saturating_add(HOURLY_SECS));
            }
        }
        // Looked up without inserting, so refused vaults leave nothing behind.
        if class == Class::Vault
            && let Some(vault) = self.vaults.get_mut(&(chain_id, address))
        {
            fresh(vault, now);
            if vault.len() >= PER_VAULT {
                let own = vault.front().map(|at| at.saturating_add(HOURLY_SECS));
                frees_at = frees_at.max(own);
            }
        }
        if let Some(at) = frees_at {
            let slot = self.deferred.entry((chain_id, class)).or_insert(at);
            *slot = (*slot).min(at);
            return false;
        }
        self.chains
            .entry((chain_id, class))
            .or_default()
            .push_back(now);
        if class == Class::Vault {
            self.vaults
                .entry((chain_id, address))
                .or_default()
                .push_back(now);
            self.trim();
        }
        true
    }

    /// True when a refused flag has waited for its window to free. The wake it stands for is
    /// counted against the chain's allowance, so deferral cannot be used to exceed it.
    pub fn release_deferred(&mut self, now: u64) -> bool {
        let due: Vec<(ChainId, Class)> = self
            .deferred
            .iter()
            .filter(|(_, at)| **at <= now)
            .map(|(key, _)| *key)
            .collect();
        for key in &due {
            self.deferred.remove(key);
            let chain = self.chains.entry(*key).or_default();
            fresh(chain, now);
            chain.push_back(now);
        }
        !due.is_empty()
    }

    fn trim(&mut self) {
        if self.vaults.len() <= MAX_TRACKED_VAULTS {
            return;
        }
        self.vaults.retain(|_, times| !times.is_empty());
        while self.vaults.len() > MAX_TRACKED_VAULTS {
            let oldest = self
                .vaults
                .iter()
                .min_by_key(|(_, times)| times.back().copied())
                .map(|(key, _)| *key);
            match oldest {
                Some(key) => self.vaults.remove(&key),
                None => break,
            };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHAIN: ChainId = 8_453;
    const QUEUED: FlagKind = FlagKind::VaultTxQueued;

    fn vault(n: u8) -> Address {
        Address::repeat_byte(n)
    }

    #[test]
    fn a_vault_wakes_at_most_three_times_an_hour() {
        let mut cap = VaultWakeCap::default();
        for i in 0..3 {
            assert!(cap.admit(CHAIN, vault(1), QUEUED, 1_000 + i));
        }
        assert!(!cap.admit(CHAIN, vault(1), QUEUED, 1_010));
        assert!(!cap.admit(CHAIN, vault(1), FlagKind::VaultConfigChange, 1_020));
        // The first wake leaves the window an hour after it was made.
        assert!(!cap.admit(CHAIN, vault(1), QUEUED, 1_000 + HOURLY_SECS - 1));
        assert!(cap.admit(CHAIN, vault(1), QUEUED, 1_000 + HOURLY_SECS));
    }

    #[test]
    fn another_vault_is_not_held_back_by_a_busy_one() {
        let mut cap = VaultWakeCap::default();
        for _ in 0..PER_VAULT {
            cap.admit(CHAIN, vault(1), QUEUED, 1_000);
        }
        assert!(!cap.admit(CHAIN, vault(1), QUEUED, 1_001));
        assert!(cap.admit(CHAIN, vault(2), QUEUED, 1_001));
    }

    #[test]
    fn a_chain_wakes_at_most_thirty_times_an_hour_across_its_vaults() {
        let mut cap = VaultWakeCap::default();
        for n in 0..30 {
            assert!(cap.admit(CHAIN, vault(n), QUEUED, 1_000));
        }
        assert!(!cap.admit(CHAIN, vault(100), QUEUED, 1_001));
        // Another chain has its own allowance.
        assert!(cap.admit(84_532, vault(100), QUEUED, 1_001));
    }

    #[test]
    fn a_refused_flag_does_not_use_up_the_allowance() {
        let mut cap = VaultWakeCap::default();
        for _ in 0..PER_VAULT {
            cap.admit(CHAIN, vault(1), QUEUED, 1_000);
        }
        for t in 1_001..1_100 {
            assert!(!cap.admit(CHAIN, vault(1), QUEUED, t));
        }
        assert!(cap.admit(CHAIN, vault(1), QUEUED, 1_000 + HOURLY_SECS));
    }

    #[test]
    fn flags_that_cannot_be_raised_by_any_contract_are_never_held_back() {
        let mut cap = VaultWakeCap::default();
        for _ in 0..100 {
            assert!(cap.admit(CHAIN, vault(1), FlagKind::HackedList, 1_000));
            assert!(cap.admit(CHAIN, vault(1), FlagKind::TransferBurst, 1_000));
        }
    }

    #[test]
    fn the_table_does_not_grow_without_bound() {
        let mut cap = VaultWakeCap::default();
        for n in 0..(MAX_TRACKED_VAULTS + 500) {
            let mut bytes = [0_u8; 20];
            bytes[16..].copy_from_slice(&u32::try_from(n).unwrap_or(0).to_be_bytes());
            // A new chain id each time so the chain's own cap never gets in the way.
            cap.admit(n as u64, Address::from(bytes), QUEUED, 1_000);
        }
        assert!(cap.vaults.len() <= MAX_TRACKED_VAULTS);
    }

    #[test]
    fn a_refused_vault_flag_is_announced_once_the_window_frees() {
        let mut cap = VaultWakeCap::default();
        for n in 0..30 {
            assert!(cap.admit(CHAIN, vault(n), QUEUED, 1_000));
        }
        assert!(!cap.admit(CHAIN, vault(100), QUEUED, 1_500));
        assert!(!cap.release_deferred(1_500));
        assert!(!cap.release_deferred(1_000 + HOURLY_SECS - 1));
        assert!(cap.release_deferred(1_000 + HOURLY_SECS));
        // The deferred wake is spent once.
        assert!(!cap.release_deferred(1_000 + HOURLY_SECS + 1));
    }

    #[test]
    fn a_vault_over_its_own_limit_is_announced_when_its_window_frees() {
        let mut cap = VaultWakeCap::default();
        for _ in 0..PER_VAULT {
            assert!(cap.admit(CHAIN, vault(1), QUEUED, 1_000));
        }
        assert!(!cap.admit(CHAIN, vault(1), QUEUED, 1_100));
        assert!(cap.release_deferred(1_000 + HOURLY_SECS));
    }

    #[test]
    fn a_deferred_wake_uses_a_slot_of_the_chain_allowance() {
        let mut cap = VaultWakeCap::default();
        for n in 0..30 {
            cap.admit(CHAIN, vault(n), QUEUED, 1_000);
        }
        cap.admit(CHAIN, vault(100), QUEUED, 1_500);
        let free = 1_000 + HOURLY_SECS;
        assert!(cap.release_deferred(free));
        // All 30 early wakes have left the window, one slot is taken by the deferred wake.
        let admitted = (0..40)
            .filter(|n| cap.admit(CHAIN, vault(200 + n), QUEUED, free))
            .count();
        assert_eq!(admitted, PER_CHAIN - 1);
    }

    #[test]
    fn flags_any_contract_can_raise_have_their_own_allowance() {
        let mut cap = VaultWakeCap::default();
        for n in 0..PER_CHAIN_OPEN {
            let n = u8::try_from(n).unwrap_or(0);
            assert!(cap.admit(CHAIN, vault(n), FlagKind::OwnershipChange, 1_000));
        }
        assert!(!cap.admit(CHAIN, vault(200), FlagKind::ProxyUpgrade, 1_001));
        assert!(cap.admit(CHAIN, vault(201), QUEUED, 1_001));
        assert!(cap.release_deferred(1_000 + HOURLY_SECS));
    }

    #[test]
    fn a_refused_vault_flag_leaves_no_entry_behind() {
        let mut cap = VaultWakeCap::default();
        for n in 0..30 {
            cap.admit(CHAIN, vault(n), QUEUED, 1_000);
        }
        let before = cap.vaults.len();
        for n in 100..200 {
            assert!(!cap.admit(CHAIN, vault(n), QUEUED, 1_001));
        }
        assert_eq!(cap.vaults.len(), before);
    }
}

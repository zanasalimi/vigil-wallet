//! Limits how often vault flags may wake every device.
//!
//! A vault's flags are real events, but anyone can deploy a vault of their own and queue
//! withdrawals on it as often as they like, and each flag would otherwise be one more wake for
//! every install. The flags themselves are never held back: they stay in the feed, which the
//! app reads on start and in the foreground. Only the push is rationed.

use std::collections::{HashMap, VecDeque};

use alloy_primitives::Address;

use crate::types::{ChainId, FlagKind, HOURLY_SECS};

/// Wakes one vault may cause in a window.
pub const PER_VAULT: usize = 3;
/// Wakes all vaults of one chain may cause in a window.
pub const PER_CHAIN: usize = 30;
/// Vaults tracked at once. Beyond this the vault with the oldest wake is forgotten, which only
/// ever lets it wake again sooner, so the table cannot be grown without bound by new addresses.
const MAX_TRACKED_VAULTS: usize = 4_096;

#[derive(Debug, Default)]
pub struct VaultWakeCap {
    vaults: HashMap<(ChainId, Address), VecDeque<u64>>,
    chains: HashMap<ChainId, VecDeque<u64>>,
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
    /// that are not vault flags always may. A refused flag is not counted, so a vault that has
    /// used its share is not held back longer by trying again.
    pub fn admit(&mut self, chain_id: ChainId, address: Address, kind: FlagKind, now: u64) -> bool {
        if !matches!(
            kind,
            FlagKind::VaultTxQueued | FlagKind::VaultConfigChange | FlagKind::VaultNoExpiry
        ) {
            return true;
        }
        let chain = self.chains.entry(chain_id).or_default();
        fresh(chain, now);
        let vault = self.vaults.entry((chain_id, address)).or_default();
        fresh(vault, now);
        if chain.len() >= PER_CHAIN || vault.len() >= PER_VAULT {
            return false;
        }
        chain.push_back(now);
        vault.push_back(now);
        self.trim();
        true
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
    fn flags_that_are_not_about_a_vault_are_never_held_back() {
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
}

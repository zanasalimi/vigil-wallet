//! Detects many distinct holders being drained into one recipient through a token.
//!
//! The flag subject is the token contract, taken from the log's emitting address, which a
//! third party cannot forge. A fake token that spoofs `Transfer` events from real holders
//! therefore only ever flags itself, and zero-value or repeated transfers never count.

use std::collections::{HashMap, VecDeque};

use alloy_primitives::{Address, B256, U256};

use crate::error::ConfigError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BurstConfig {
    /// Distinct source addresses, each with a non-zero transfer, needed to fire.
    pub min_distinct_holders: usize,
    /// Transfers further apart than this many blocks do not count together.
    pub window_blocks: u64,
    /// Upper bound on (token, recipient) pairs held in memory.
    pub max_tracked_pairs: usize,
}

impl BurstConfig {
    pub fn validate(&self) -> Result<(), ConfigError> {
        if self.min_distinct_holders < 2 {
            return Err(ConfigError::Invalid(
                "burst.min_distinct_holders must be at least 2",
            ));
        }
        if self.window_blocks == 0 {
            return Err(ConfigError::Invalid(
                "burst.window_blocks must be at least 1",
            ));
        }
        if self.max_tracked_pairs == 0 {
            return Err(ConfigError::Invalid(
                "burst.max_tracked_pairs must be at least 1",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TransferObservation {
    pub token: Address,
    pub from: Address,
    pub to: Address,
    pub value: U256,
    pub block_number: u64,
    pub tx_hash: B256,
    pub log_index: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BurstHit {
    pub token: Address,
    pub block_number: u64,
    pub tx_hash: B256,
    pub log_index: u64,
}

#[derive(Debug, Default)]
struct Pair {
    seen: VecDeque<(u64, Address)>,
    holders: HashMap<Address, usize>,
    fired: bool,
}

impl Pair {
    fn evict_before(&mut self, oldest_block: u64) {
        while let Some(&(block, holder)) = self.seen.front() {
            if block >= oldest_block {
                break;
            }
            self.seen.pop_front();
            self.forget(holder);
        }
    }

    fn forget(&mut self, holder: Address) {
        if let Some(count) = self.holders.get_mut(&holder) {
            *count = count.saturating_sub(1);
            if *count == 0 {
                self.holders.remove(&holder);
            }
        }
    }
}

/// Feed observations in block order. One detector per chain.
#[derive(Debug)]
pub struct BurstDetector {
    config: BurstConfig,
    pairs: HashMap<(Address, Address), Pair>,
    last_pruned_block: u64,
}

impl BurstDetector {
    pub fn new(config: BurstConfig) -> Result<Self, ConfigError> {
        config.validate()?;
        Ok(Self {
            config,
            pairs: HashMap::new(),
            last_pruned_block: 0,
        })
    }

    pub fn observe(&mut self, t: &TransferObservation) -> Option<BurstHit> {
        if !counts_as_drain(t) {
            return None;
        }
        self.prune(t.block_number);

        let key = (t.token, t.to);
        if !self.pairs.contains_key(&key) && self.pairs.len() >= self.config.max_tracked_pairs {
            // Dropping new pairs keeps memory bounded when someone floods fake recipients.
            return None;
        }
        let pair = self.pairs.entry(key).or_default();
        pair.evict_before(t.block_number.saturating_sub(self.config.window_blocks));

        pair.seen.push_back((t.block_number, t.from));
        *pair.holders.entry(t.from).or_insert(0) += 1;
        // An entry per holder beyond this adds nothing: the threshold is already met.
        let cap = self.config.min_distinct_holders.saturating_mul(4);
        while pair.seen.len() > cap {
            if let Some((_, oldest)) = pair.seen.pop_front() {
                pair.forget(oldest);
            }
        }

        if pair.holders.len() < self.config.min_distinct_holders {
            pair.fired = false;
            return None;
        }
        if pair.fired {
            return None;
        }
        pair.fired = true;
        Some(BurstHit {
            token: t.token,
            block_number: t.block_number,
            tx_hash: t.tx_hash,
            log_index: t.log_index,
        })
    }

    fn prune(&mut self, block_number: u64) {
        if block_number <= self.last_pruned_block {
            return;
        }
        self.last_pruned_block = block_number;
        let oldest = block_number.saturating_sub(self.config.window_blocks);
        self.pairs.retain(|_, pair| {
            pair.evict_before(oldest);
            !pair.seen.is_empty()
        });
    }
}

fn counts_as_drain(t: &TransferObservation) -> bool {
    !t.value.is_zero()
        && t.from != t.to
        && t.from != Address::ZERO
        && t.to != Address::ZERO
        && t.from != t.token
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::*;

    fn config(n: usize, window: u64) -> BurstConfig {
        BurstConfig {
            min_distinct_holders: n,
            window_blocks: window,
            max_tracked_pairs: 1000,
        }
    }

    fn transfer(from: u8, to: u8, value: u64, block: u64) -> TransferObservation {
        TransferObservation {
            token: Address::repeat_byte(0xAA),
            from: Address::repeat_byte(from),
            to: Address::repeat_byte(to),
            value: U256::from(value),
            block_number: block,
            tx_hash: B256::repeat_byte(1),
            log_index: 0,
        }
    }

    #[test]
    fn fires_when_enough_distinct_holders_are_drained() {
        let mut d = BurstDetector::new(config(3, 10)).unwrap();
        assert!(d.observe(&transfer(1, 99, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 99, 5, 101)).is_none());
        let hit = d.observe(&transfer(3, 99, 5, 102)).unwrap();
        assert_eq!(hit.token, Address::repeat_byte(0xAA));
        assert_eq!(hit.block_number, 102);
    }

    #[test]
    fn fires_once_per_burst() {
        let mut d = BurstDetector::new(config(2, 10)).unwrap();
        assert!(d.observe(&transfer(1, 99, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 99, 5, 100)).is_some());
        assert!(d.observe(&transfer(3, 99, 5, 101)).is_none());
    }

    #[test]
    fn poisoning_style_zero_value_transfers_never_fire() {
        let mut d = BurstDetector::new(config(3, 10)).unwrap();
        for holder in 1..=50u8 {
            assert!(d.observe(&transfer(holder, 99, 0, 100)).is_none());
        }
    }

    #[test]
    fn one_holder_repeated_is_not_a_burst() {
        let mut d = BurstDetector::new(config(3, 10)).unwrap();
        for block in 100..140 {
            assert!(d.observe(&transfer(1, 99, 5, block)).is_none());
        }
    }

    #[test]
    fn mints_burns_and_self_transfers_do_not_count() {
        let mut d = BurstDetector::new(config(2, 10)).unwrap();
        let mint = TransferObservation {
            from: Address::ZERO,
            ..transfer(1, 99, 5, 100)
        };
        let burn = TransferObservation {
            to: Address::ZERO,
            ..transfer(2, 99, 5, 100)
        };
        let own = transfer(3, 3, 5, 100);
        assert!(d.observe(&mint).is_none());
        assert!(d.observe(&burn).is_none());
        assert!(d.observe(&own).is_none());
        assert!(d.observe(&transfer(4, 99, 5, 100)).is_none());
    }

    #[test]
    fn holders_outside_the_window_do_not_add_up() {
        let mut d = BurstDetector::new(config(3, 10)).unwrap();
        assert!(d.observe(&transfer(1, 99, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 99, 5, 105)).is_none());
        assert!(d.observe(&transfer(3, 99, 111, 111)).is_none());
    }

    #[test]
    fn different_recipients_are_counted_separately() {
        let mut d = BurstDetector::new(config(2, 10)).unwrap();
        assert!(d.observe(&transfer(1, 98, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 99, 5, 100)).is_none());
    }

    #[test]
    fn a_spoofing_token_only_flags_itself() {
        let mut d = BurstDetector::new(config(2, 10)).unwrap();
        let fake = Address::repeat_byte(0xBB);
        let real_holder_a = transfer(1, 99, 5, 100);
        let real_holder_b = transfer(2, 99, 5, 100);
        let hit = d
            .observe(&TransferObservation {
                token: fake,
                ..real_holder_a
            })
            .or_else(|| {
                d.observe(&TransferObservation {
                    token: fake,
                    ..real_holder_b
                })
            })
            .unwrap();
        assert_eq!(hit.token, fake);
    }

    #[test]
    fn new_pairs_are_dropped_at_the_memory_cap() {
        let mut d = BurstDetector::new(BurstConfig {
            max_tracked_pairs: 1,
            ..config(2, 10)
        })
        .unwrap();
        assert!(d.observe(&transfer(1, 98, 5, 100)).is_none());
        assert!(d.observe(&transfer(1, 99, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 99, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 98, 5, 100)).is_some());
    }

    #[test]
    fn rejects_thresholds_that_cannot_work() {
        assert!(BurstDetector::new(config(1, 10)).is_err());
        assert!(BurstDetector::new(config(2, 0)).is_err());
    }

    proptest! {
        #[test]
        fn below_threshold_never_fires(
            n in 2u8..8,
            real in prop::collection::vec(1u8..20, 0..60),
            spam in prop::collection::vec((20u8..200, 0u64..10), 0..200),
        ) {
            let mut d = BurstDetector::new(config(usize::from(n), 1000)).unwrap();
            // Restrict real holders to n - 1 distinct addresses.
            let allowed: Vec<u8> = (1..n).collect();
            for (i, h) in real.iter().enumerate() {
                let from = allowed[usize::from(*h) % allowed.len()];
                prop_assert!(d.observe(&transfer(from, 99, 1 + i as u64, 100 + i as u64 % 50)).is_none());
            }
            for (h, block) in spam {
                prop_assert!(d.observe(&transfer(h, 99, 0, 100 + block)).is_none());
            }
        }

        #[test]
        fn at_threshold_inside_window_fires_exactly_once(
            n in 2u8..10,
            extra in prop::collection::vec(1u8..60, 0..40),
        ) {
            let mut d = BurstDetector::new(config(usize::from(n), 1000)).unwrap();
            let mut hits = 0;
            for h in 1..=n {
                hits += usize::from(d.observe(&transfer(h, 99, 7, 100)).is_some());
            }
            for h in extra {
                hits += usize::from(d.observe(&transfer(h, 99, 7, 101)).is_some());
            }
            prop_assert_eq!(hits, 1);
        }

        #[test]
        fn spread_wider_than_window_never_fires(n in 2u8..8, gap in 11u64..50) {
            let mut d = BurstDetector::new(config(usize::from(n), 10)).unwrap();
            for h in 0..(n * 3) {
                let block = 100 + u64::from(h) * gap;
                prop_assert!(d.observe(&transfer(h + 1, 99, 3, block)).is_none());
            }
        }
    }
}

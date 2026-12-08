//! The install's union alert filter: a counting Bloom filter of 8 192 four-bit counters
//! (4 KiB) with 7 hash functions over `keccak256(install_salt || chain_id || address)`.
//! Counters saturate at 15 and a saturated counter is never decremented, so removals cannot
//! corrupt the filter. Each hash function takes 14 bits of the entry hash: bytes `2j` and
//! `2j + 1` as a big-endian integer, masked to 13 bits.

use alloy_primitives::keccak256;

use super::{KeyError, fill_random};

pub const FILTER_LEN: usize = 4096;
/// Entries each slot always contributes, whatever it uses.
pub const INSERTS_PER_SLOT: usize = 256;

const COUNTERS: usize = FILTER_LEN * 2;
const HASHES: usize = 7;
const SATURATED: u8 = 15;

pub fn entry_hash(install_salt: &[u8; 32], chain_id: u64, address: &[u8; 20]) -> [u8; 32] {
    let mut input = Vec::with_capacity(32 + 8 + 20);
    input.extend_from_slice(install_salt);
    input.extend_from_slice(&chain_id.to_be_bytes());
    input.extend_from_slice(address);
    keccak256(&input).0
}

fn positions(entry: &[u8; 32]) -> impl Iterator<Item = usize> + '_ {
    entry
        .as_chunks::<2>()
        .0
        .iter()
        .take(HASHES)
        .map(|pair| usize::from(u16::from_be_bytes(*pair)) % COUNTERS)
}

fn counter(filter: &[u8], position: usize) -> Option<u8> {
    let byte = *filter.get(position / 2)?;
    Some(if position.is_multiple_of(2) {
        byte & 0x0f
    } else {
        byte >> 4
    })
}

fn set_counter(filter: &mut [u8], position: usize, value: u8) -> Option<()> {
    let byte = filter.get_mut(position / 2)?;
    *byte = if position.is_multiple_of(2) {
        (*byte & 0xf0) | value
    } else {
        (*byte & 0x0f) | (value << 4)
    };
    Some(())
}

pub fn insert(filter: &mut [u8], entry: &[u8; 32]) -> Result<(), KeyError> {
    if filter.len() != FILTER_LEN {
        return Err(KeyError::Internal);
    }
    for position in positions(entry) {
        let value = counter(filter, position).ok_or(KeyError::Internal)?;
        set_counter(filter, position, (value + 1).min(SATURATED)).ok_or(KeyError::Internal)?;
    }
    Ok(())
}

pub fn remove(filter: &mut [u8], entry: &[u8; 32]) -> Result<(), KeyError> {
    if filter.len() != FILTER_LEN {
        return Err(KeyError::Internal);
    }
    for position in positions(entry) {
        let value = counter(filter, position).ok_or(KeyError::Internal)?;
        if value != 0 && value != SATURATED {
            set_counter(filter, position, value - 1).ok_or(KeyError::Internal)?;
        }
    }
    Ok(())
}

pub fn contains(filter: &[u8], entry: &[u8; 32]) -> bool {
    filter.len() == FILTER_LEN
        && positions(entry).all(|position| counter(filter, position).is_some_and(|c| c > 0))
}

/// A fresh filter holding `2 * INSERTS_PER_SLOT` random entries, as at setup: the slots have no
/// spenders to match yet, but the filter must already look used.
pub(crate) fn random_filter() -> Result<Vec<u8>, KeyError> {
    let mut filter = vec![0u8; FILTER_LEN];
    for _ in 0..2 * INSERTS_PER_SLOT {
        let mut entry = [0u8; 32];
        fill_random(&mut entry)?;
        insert(&mut filter, &entry)?;
    }
    Ok(filter)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(byte: u8) -> [u8; 32] {
        entry_hash(&[1; 32], 1, &[byte; 20])
    }

    #[test]
    fn an_inserted_entry_is_found_and_an_unrelated_one_is_not() {
        let mut filter = vec![0u8; FILTER_LEN];
        insert(&mut filter, &entry(1)).unwrap();
        assert!(contains(&filter, &entry(1)));
        assert!(!contains(&filter, &entry(2)));
    }

    #[test]
    fn removing_an_entry_restores_the_empty_filter() {
        let mut filter = vec![0u8; FILTER_LEN];
        insert(&mut filter, &entry(1)).unwrap();
        remove(&mut filter, &entry(1)).unwrap();
        assert_eq!(filter, vec![0u8; FILTER_LEN]);
    }

    #[test]
    fn removal_leaves_other_entries_in_place() {
        let mut filter = vec![0u8; FILTER_LEN];
        insert(&mut filter, &entry(1)).unwrap();
        insert(&mut filter, &entry(1)).unwrap();
        insert(&mut filter, &entry(2)).unwrap();
        remove(&mut filter, &entry(1)).unwrap();
        assert!(contains(&filter, &entry(1)) && contains(&filter, &entry(2)));
    }

    #[test]
    fn counters_saturate_at_fifteen_and_never_come_back_down() {
        let mut filter = vec![0u8; FILTER_LEN];
        for _ in 0..40 {
            insert(&mut filter, &entry(1)).unwrap();
        }
        for position in positions(&entry(1)) {
            assert_eq!(counter(&filter, position), Some(15));
        }
        for _ in 0..40 {
            remove(&mut filter, &entry(1)).unwrap();
        }
        assert!(contains(&filter, &entry(1)));
    }

    #[test]
    fn the_entry_hash_covers_salt_chain_and_address() {
        let base = entry_hash(&[1; 32], 1, &[7; 20]);
        assert_ne!(base, entry_hash(&[2; 32], 1, &[7; 20]));
        assert_ne!(base, entry_hash(&[1; 32], 2, &[7; 20]));
        assert_ne!(base, entry_hash(&[1; 32], 1, &[8; 20]));
    }

    #[test]
    fn counter_positions_use_fourteen_bits_of_seven_pairs() {
        let mut hash = [0u8; 32];
        for (index, byte) in hash.iter_mut().enumerate() {
            *byte = u8::try_from(index).unwrap();
        }
        let expected: Vec<usize> = (0..7)
            .map(|j| usize::from(u16::from_be_bytes([2 * j, 2 * j + 1])) % 8192)
            .collect();
        assert_eq!(positions(&hash).collect::<Vec<_>>(), expected);
    }

    #[test]
    fn a_fresh_filter_is_4_kib_and_holds_512_inserts_worth_of_counters() {
        let filter = random_filter().unwrap();
        assert_eq!(filter.len(), 4096);
        let total: usize = (0..COUNTERS)
            .map(|position| usize::from(counter(&filter, position).unwrap()))
            .sum();
        // 512 entries x 7 counters, minus any lost to saturation (none expected at this fill).
        assert_eq!(total, 512 * 7);
    }

    #[test]
    fn wrong_sized_filters_are_refused() {
        assert_eq!(insert(&mut [0u8; 10], &entry(1)), Err(KeyError::Internal));
        assert!(!contains(&[0u8; 10], &entry(1)));
    }
}

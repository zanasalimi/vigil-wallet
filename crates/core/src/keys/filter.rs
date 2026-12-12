//! The install's union alert filter: a counting Bloom filter of 8 192 four-bit counters
//! (4 KiB) with 7 hash functions over `keccak256(install_salt || chain_id || address)`.
//! Counters saturate at 15 and a saturated counter is never decremented, so removals cannot
//! corrupt the filter. Each hash function takes 14 bits of the entry hash: bytes `2j` and
//! `2j + 1` as a big-endian integer, masked to 13 bits.

use alloy_primitives::{Address, keccak256};
use hkdf::Hkdf;
use sha2::Sha256;
use subtle::ConstantTimeEq;

use super::common::common_entries;
use super::{KeyError, fill_random};

pub const FILTER_LEN: usize = 4096;
/// Entries each slot always contributes, whatever it uses.
pub const INSERTS_PER_SLOT: usize = 256;

const SETUP_PAD_INFO: &[u8] = b"VIGIL-FILTER-SETUP-PAD-V1";
const LIST_TAG_INFO: &[u8] = b"VIGIL-FILTER-LIST-TAG-V1";
/// The last entry of every list is a tag over the others, so the entries a slot may remove are
/// the ones it wrote itself; the other `CONTENT_ENTRIES` carry the slot's contracts and padding.
const CONTENT_ENTRIES: usize = INSERTS_PER_SLOT - 1;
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

/// Derives the entry at `index` of a slot's setup padding from the slot's entropy. The padding
/// is random to anyone without the entropy, and the slot can regenerate it, so a slot that has
/// stored no list of its own inserts can still remove exactly what setup put in for it. The
/// decoy slot is created after setup with fresh keys but the entropy it derives from the real
/// one, which is why the padding hangs on that and not on a key.
fn setup_pad(install_salt: &[u8], entropy: &[u8], index: u16) -> Result<[u8; 32], KeyError> {
    let mut info = Vec::with_capacity(SETUP_PAD_INFO.len() + 2);
    info.extend_from_slice(SETUP_PAD_INFO);
    info.extend_from_slice(&index.to_be_bytes());
    let mut entry = [0u8; 32];
    Hkdf::<Sha256>::new(Some(install_salt), entropy)
        .expand(&info, &mut entry)
        .map_err(|_| KeyError::Internal)?;
    Ok(entry)
}

/// Binds a list to the slot that wrote it. Removing entries decrements counters the other slot
/// shares, so a list that is not this slot's own, from a restore, a mix-up or a hostile caller,
/// must never reach `remove`.
fn list_tag(install_salt: &[u8], entropy: &[u8], content: &[u8]) -> Result<[u8; 32], KeyError> {
    let mut info = Vec::with_capacity(LIST_TAG_INFO.len() + content.len());
    info.extend_from_slice(LIST_TAG_INFO);
    info.extend_from_slice(content);
    let mut tag = [0u8; 32];
    Hkdf::<Sha256>::new(Some(install_salt), entropy)
        .expand(&info, &mut tag)
        .map_err(|_| KeyError::Internal)?;
    Ok(tag)
}

fn tagged(install_salt: &[u8], entropy: &[u8], mut content: Vec<u8>) -> Result<Vec<u8>, KeyError> {
    let tag = list_tag(install_salt, entropy, &content)?;
    content.extend_from_slice(&tag);
    Ok(content)
}

/// The inserts a slot made at setup, as a list in the format `rebuild` takes and returns.
pub(crate) fn setup_inserts(install_salt: &[u8], entropy: &[u8]) -> Result<Vec<u8>, KeyError> {
    let mut list = Vec::with_capacity(INSERTS_PER_SLOT * 32);
    for index in 0..CONTENT_ENTRIES {
        let index = u16::try_from(index).map_err(|_| KeyError::Internal)?;
        list.extend_from_slice(&setup_pad(install_salt, entropy, index)?);
    }
    tagged(install_salt, entropy, list)
}

/// A fresh filter holding both slots' setup padding, `2 * INSERTS_PER_SLOT` entries: neither
/// slot has spenders to match yet, but the filter must already look used.
pub(crate) fn setup_filter(
    install_salt: &[u8],
    entropy_a: &[u8],
    entropy_b: &[u8],
) -> Result<Vec<u8>, KeyError> {
    let mut filter = vec![0u8; FILTER_LEN];
    for list in [
        setup_inserts(install_salt, entropy_a)?,
        setup_inserts(install_salt, entropy_b)?,
    ] {
        for entry in list.as_chunks::<32>().0 {
            insert(&mut filter, entry)?;
        }
    }
    Ok(filter)
}

/// What one slot puts in the filter: contracts it approved and tokens it holds or has flagged.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FilterEntry {
    pub chain_id: u64,
    pub address: Address,
}

/// A filter and the slot's new list of inserts to keep in its own persona store.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FilterUpdate {
    pub filter: Vec<u8>,
    /// `INSERTS_PER_SLOT` entry hashes of 32 bytes, in the order they were inserted.
    pub inserts: Vec<u8>,
}

/// Replaces one slot's `INSERTS_PER_SLOT` inserts: removes `previous` (empty means the slot's
/// setup padding) and inserts a new list, so the filter's fill never changes. A `previous` that
/// this slot did not write is refused before anything is removed.
///
/// The new list is the compiled-in common contracts of every supported chain, always in full;
/// then `own`, oldest first, keeping the newest when they do not all fit; then random entries
/// up to the fixed count. The caller keeps the returned list in its encrypted persona store.
pub(crate) fn rebuild(
    install_salt: &[u8],
    filter: &[u8],
    previous: &[u8],
    entropy: &[u8],
    own: &[FilterEntry],
) -> Result<FilterUpdate, KeyError> {
    let salt: &[u8; 32] = install_salt.try_into().map_err(|_| KeyError::Corrupted)?;
    if filter.len() != FILTER_LEN {
        return Err(KeyError::Corrupted);
    }
    let previous = if previous.is_empty() {
        setup_inserts(install_salt, entropy)?
    } else {
        previous.to_vec()
    };
    let Some((content, tag)) = previous.split_at_checked(CONTENT_ENTRIES * 32) else {
        return Err(KeyError::Corrupted);
    };
    if tag.len() != 32 {
        return Err(KeyError::Corrupted);
    }
    if !bool::from(list_tag(install_salt, entropy, content)?.ct_eq(tag)) {
        return Err(KeyError::Corrupted);
    }

    let mut next: Vec<[u8; 32]> = common_entries()
        .map(|(chain_id, address)| entry_hash(salt, chain_id, &address.0.0))
        .collect();
    next.sort_unstable();
    next.dedup();
    next.truncate(CONTENT_ENTRIES);
    let room = CONTENT_ENTRIES - next.len();
    let mut chosen: Vec<[u8; 32]> = Vec::new();
    for entry in own.iter().rev() {
        let hash = entry_hash(salt, entry.chain_id, &entry.address.0.0);
        if chosen.len() < room && !next.contains(&hash) && !chosen.contains(&hash) {
            chosen.push(hash);
        }
    }
    chosen.reverse();
    next.extend(chosen);
    while next.len() < CONTENT_ENTRIES {
        let mut entry = [0u8; 32];
        fill_random(&mut entry)?;
        next.push(entry);
    }
    let tag = list_tag(install_salt, entropy, &next.concat())?;
    next.push(tag);

    let mut updated = filter.to_vec();
    for entry in previous.as_chunks::<32>().0 {
        remove(&mut updated, entry)?;
    }
    for entry in &next {
        insert(&mut updated, entry)?;
    }
    Ok(FilterUpdate {
        filter: updated,
        inserts: next.concat(),
    })
}

/// Whether any of `entries` may be in the filter. A hit is not proof: about one in a hundred
/// unrelated addresses hits too.
pub(crate) fn contains_any<'a>(
    install_salt: &[u8; 32],
    filter: &[u8],
    entries: impl IntoIterator<Item = (u64, &'a Address)>,
) -> bool {
    entries.into_iter().any(|(chain_id, address)| {
        contains(filter, &entry_hash(install_salt, chain_id, &address.0.0))
    })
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
        let filter = setup_filter(&[9; 32], &[1; 16], &[2; 16]).unwrap();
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

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The union filter: each slot replaces exactly its own inserts, the fill never changes, and
//! nothing about how many personas exist or how much each uses can be read from its size.

mod keys_support;

use alloy_primitives::{Address, address};
use keys_support::*;
use vigil_core::keys::filter::{FILTER_LEN, INSERTS_PER_SLOT, contains, entry_hash};
use vigil_core::keys::{
    DEVICE_FLOOR, FilterEntry, FilterUpdate, KeyError, Session, SlotMode, provision, unlock,
};

const CHAIN: u64 = 84_532;
const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");

struct Install {
    salt: [u8; 32],
    filter: Vec<u8>,
    real: Session,
    decoy: Session,
}

fn install() -> Install {
    let hardware = TestHardware::android();
    let provisioned = provision(
        &entropy(),
        SlotMode::Wallet,
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let real = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let sealed = real
        .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &hardware)
        .unwrap();
    let decoy = unlock(
        SECOND_PASSWORD,
        &provisioned.slot_a,
        &sealed.slot,
        &hardware,
    )
    .unwrap();
    Install {
        salt: provisioned.install_salt,
        filter: provisioned.filter,
        real,
        decoy,
    }
}

fn entry(byte: u8) -> FilterEntry {
    FilterEntry {
        chain_id: CHAIN,
        address: Address::repeat_byte(byte),
    }
}

fn update(
    session: &Session,
    install: &Install,
    filter: &[u8],
    previous: &[u8],
    own: &[FilterEntry],
) -> FilterUpdate {
    session
        .update_filter(&install.salt, filter, previous, own)
        .unwrap()
}

/// Sum of all four-bit counters: the number of inserts times seven while nothing saturates.
fn fill(filter: &[u8]) -> usize {
    filter
        .iter()
        .map(|byte| usize::from(byte & 0x0f) + usize::from(byte >> 4))
        .sum()
}

fn in_filter(install: &Install, filter: &[u8], entry: &FilterEntry) -> bool {
    contains(
        filter,
        &entry_hash(&install.salt, entry.chain_id, &entry.address.0.0),
    )
}

#[test]
fn setup_fills_the_filter_with_512_inserts() {
    let install = install();
    assert_eq!(install.filter.len(), FILTER_LEN);
    assert_eq!(fill(&install.filter), 2 * INSERTS_PER_SLOT * 7);
}

#[test]
fn an_update_keeps_the_size_and_the_fill_whatever_the_persona_holds() {
    let install = install();
    let many: Vec<FilterEntry> = (0..=255u8)
        .map(entry)
        .chain((0..=255u8).map(|b| FilterEntry {
            chain_id: 1,
            address: Address::repeat_byte(b),
        }))
        .collect();
    for own in [&[][..], &[entry(1)], &many[..]] {
        let result = update(&install.real, &install, &install.filter, &[], own);
        assert_eq!(result.filter.len(), FILTER_LEN);
        assert_eq!(result.inserts.len(), INSERTS_PER_SLOT * 32);
        assert_eq!(
            fill(&result.filter),
            2 * INSERTS_PER_SLOT * 7,
            "{} entries",
            own.len()
        );
    }
}

#[test]
fn own_entries_are_found_and_unrelated_ones_are_not() {
    let install = install();
    let result = update(
        &install.real,
        &install,
        &install.filter,
        &[],
        &[entry(1), entry(2)],
    );
    assert!(in_filter(&install, &result.filter, &entry(1)));
    assert!(in_filter(&install, &result.filter, &entry(2)));
    assert!(!in_filter(&install, &result.filter, &entry(3)));
}

#[test]
fn the_common_contracts_are_in_whatever_the_persona_holds() {
    let install = install();
    let common = FilterEntry {
        chain_id: 1,
        address: PERMIT2,
    };
    for session in [&install.real, &install.decoy] {
        let result = update(session, &install, &install.filter, &[], &[]);
        assert!(in_filter(&install, &result.filter, &common));
        assert!(in_filter(
            &install,
            &result.filter,
            &FilterEntry {
                chain_id: 11_155_111,
                address: PERMIT2
            }
        ));
    }
}

#[test]
fn an_own_entry_that_is_already_common_takes_no_extra_slot() {
    let install = install();
    let with = update(
        &install.real,
        &install,
        &install.filter,
        &[],
        &[FilterEntry {
            chain_id: 1,
            address: PERMIT2,
        }],
    );
    assert_eq!(fill(&with.filter), 2 * INSERTS_PER_SLOT * 7);
}

#[test]
fn the_next_update_removes_what_the_last_one_inserted() {
    let install = install();
    let first = update(&install.real, &install, &install.filter, &[], &[entry(1)]);
    let second = update(
        &install.real,
        &install,
        &first.filter,
        &first.inserts,
        &[entry(2)],
    );
    assert!(in_filter(&install, &second.filter, &entry(2)));
    assert!(!in_filter(&install, &second.filter, &entry(1)));
    assert_eq!(fill(&second.filter), 2 * INSERTS_PER_SLOT * 7);
    assert_ne!(first.inserts, second.inserts);
}

#[test]
fn the_two_slots_never_touch_each_others_inserts() {
    let install = install();
    let a = update(&install.real, &install, &install.filter, &[], &[entry(1)]);
    let b = update(&install.decoy, &install, &a.filter, &[], &[entry(2)]);
    assert!(
        in_filter(&install, &b.filter, &entry(1)),
        "slot A's entry survives slot B's update"
    );
    assert!(in_filter(&install, &b.filter, &entry(2)));
    assert_eq!(fill(&b.filter), 2 * INSERTS_PER_SLOT * 7);
    let again = update(&install.real, &install, &b.filter, &a.inserts, &[entry(3)]);
    assert!(
        in_filter(&install, &again.filter, &entry(2)),
        "slot B's entry survives slot A's update"
    );
    assert!(!in_filter(&install, &again.filter, &entry(1)));
    assert_eq!(fill(&again.filter), 2 * INSERTS_PER_SLOT * 7);
}

#[test]
fn updating_in_either_order_leaves_the_same_fill() {
    let install = install();
    let ab = {
        let a = update(&install.real, &install, &install.filter, &[], &[entry(1)]);
        update(&install.decoy, &install, &a.filter, &[], &[entry(2)])
    };
    let ba = {
        let b = update(&install.decoy, &install, &install.filter, &[], &[entry(2)]);
        update(&install.real, &install, &b.filter, &[], &[entry(1)])
    };
    assert_eq!(fill(&ab.filter), fill(&ba.filter));
}

#[test]
fn more_entries_than_fit_keep_the_newest() {
    let install = install();
    let own: Vec<FilterEntry> = (0..400u16)
        .map(|n| FilterEntry {
            chain_id: CHAIN,
            address: Address::left_padding_from(&n.to_be_bytes()),
        })
        .collect();
    let result = update(&install.real, &install, &install.filter, &[], &own);
    let stored = |entry: &FilterEntry| {
        let hash = entry_hash(&install.salt, entry.chain_id, &entry.address.0.0);
        result.inserts.chunks(32).any(|chunk| chunk == hash)
    };
    assert!(stored(own.last().unwrap()));
    assert!(!stored(own.first().unwrap()));
    assert_eq!(fill(&result.filter), 2 * INSERTS_PER_SLOT * 7);
}

#[test]
fn padding_is_fresh_on_every_update() {
    let install = install();
    let first = update(&install.real, &install, &install.filter, &[], &[]);
    let second = update(&install.real, &install, &install.filter, &[], &[]);
    assert_ne!(first.inserts, second.inserts);
}

#[test]
fn a_wrong_sized_salt_filter_or_list_is_refused() {
    let install = install();
    let ok = |salt: &[u8], filter: &[u8], previous: &[u8]| {
        install.real.update_filter(salt, filter, previous, &[])
    };
    assert!(ok(&install.salt, &install.filter, &[]).is_ok());
    assert_eq!(
        ok(&install.salt[..31], &install.filter, &[]).unwrap_err(),
        KeyError::Corrupted
    );
    assert_eq!(
        ok(&install.salt, &install.filter[..FILTER_LEN - 1], &[]).unwrap_err(),
        KeyError::Corrupted
    );
    assert_eq!(
        ok(&install.salt, &install.filter, &[0; 31]).unwrap_err(),
        KeyError::Corrupted
    );
    assert_eq!(
        ok(&install.salt, &install.filter, &[0; 32 * 255]).unwrap_err(),
        KeyError::Corrupted
    );
}

#[test]
fn another_slots_list_is_refused_as_previous_instead_of_being_removed() {
    let install = install();
    let a = update(&install.real, &install, &install.filter, &[], &[entry(1)]);
    // Slot B hands over slot A's list, as a mixed-up restore or a hostile caller would.
    let refused = install
        .decoy
        .update_filter(&install.salt, &a.filter, &a.inserts, &[entry(2)]);
    assert_eq!(refused.unwrap_err(), KeyError::Corrupted);
    // Nothing was written, and slot A can still replace its own list from the same filter.
    let own = update(&install.real, &install, &a.filter, &a.inserts, &[entry(3)]);
    assert!(in_filter(&install, &own.filter, &entry(3)));
    assert_eq!(fill(&own.filter), 2 * INSERTS_PER_SLOT * 7);
}

#[test]
fn a_list_with_one_entry_changed_is_refused() {
    let install = install();
    let a = update(&install.real, &install, &install.filter, &[], &[entry(1)]);
    let mut forged = a.inserts.clone();
    forged[0] ^= 1;
    let refused = install
        .real
        .update_filter(&install.salt, &a.filter, &forged, &[]);
    assert_eq!(refused.unwrap_err(), KeyError::Corrupted);
}

#[test]
fn the_decoy_address_of_the_real_slot_is_the_decoys_own_account() {
    let install = install();
    for index in [0, 1, 7] {
        assert_eq!(
            install.real.decoy_address(index).unwrap(),
            install.decoy.address(index).unwrap()
        );
    }
}

#[test]
fn the_decoy_slot_answers_in_the_same_shape_with_an_address_nothing_else_uses() {
    let install = install();
    let from_decoy = install.decoy.decoy_address(0).unwrap();
    assert_eq!(from_decoy.len(), 42);
    assert!(from_decoy.starts_with("0x"));
    for known in [
        install.real.address(0).unwrap(),
        install.decoy.address(0).unwrap(),
        install.real.decoy_address(0).unwrap(),
    ] {
        assert_ne!(from_decoy, known);
    }
    assert_eq!(from_decoy, install.decoy.decoy_address(0).unwrap());
}

#[test]
fn the_decoy_address_rejects_the_same_indexes_in_either_slot() {
    let install = install();
    for session in [&install.real, &install.decoy] {
        assert!(session.decoy_address((1 << 31) - 1).is_ok());
        assert_eq!(
            session.decoy_address(1 << 31),
            Err(KeyError::IndexOutOfRange)
        );
    }
}

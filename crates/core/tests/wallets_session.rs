#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The wallet list's key-backed functions: the persona's own addresses and one address per
//! list position.

mod keys_support;

use alloy_primitives::Address;
use keys_support::*;
use vigil_core::keys::{GuardianKey, Session, unlock};
use vigil_core::wallets::{LIST_LEN, MAX_WALLETS, WalletError, WalletList, pad_wallet_address};

const IMPORTED: [u8; 32] = [0x31; 32];

fn session() -> Session {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap()
}

fn derived(session: &Session, index: u32) -> Address {
    session.address(index).unwrap().parse().unwrap()
}

/// (kind, index or slot, id, address, name) rows in the documented layout.
fn list_bytes(next_index: u8, rows: &[(u8, u8, u32, Address, &str)]) -> Vec<u8> {
    let mut out = vec![0u8; LIST_LEN];
    out[..5].copy_from_slice(b"VGWL\x01");
    out[6] = next_index;
    out[8..12].copy_from_slice(&100u32.to_be_bytes());
    out[12] = u8::try_from(rows.len()).unwrap();
    for (i, (kind, field, id, address, name)) in rows.iter().enumerate() {
        let at = 16 + 128 * i;
        out[at] = *kind;
        out[at + 1] = *field;
        out[at + 2..at + 6].copy_from_slice(&id.to_be_bytes());
        out[at + 6..at + 26].copy_from_slice(address.as_slice());
        out[at + 26] = u8::try_from(name.len()).unwrap();
        out[at + 27..at + 27 + name.len()].copy_from_slice(name.as_bytes());
    }
    out
}

#[test]
fn own_addresses_are_this_personas_accounts_imports_and_guardian_keys_only() {
    let mut session = session();
    let imported: Address = session
        .import_key(&IMPORTED)
        .unwrap()
        .key
        .address
        .parse()
        .unwrap();
    let own = session.own_addresses().unwrap();
    assert_eq!(derived(&session, 0).to_checksum(None), TEST_JUNK_ADDRESS_0);
    for index in [0, 1, 37, 63] {
        assert!(own.contains(&derived(&session, index)), "{index}");
    }
    assert!(!own.contains(&derived(&session, 64)));
    assert!(own.contains(&imported));
    for index in [0, 63] {
        let guardian = session
            .guardian_address(GuardianKey::Tree { index })
            .unwrap();
        assert!(own.contains(&guardian));
    }
    // The second persona's accounts are never consulted.
    let decoy: Address = session.decoy_address(0).unwrap().parse().unwrap();
    assert!(!own.contains(&decoy));
    assert!(!own.contains(&Address::repeat_byte(0x42)));
}

#[test]
fn the_first_wallet_index_moves_past_a_reserved_account_zero() {
    let mut session = session();
    assert_eq!(session.first_wallet_index(), 0);
    let account_zero = derived(&session, 0);
    session.reserve_legacy_guardian(account_zero).unwrap();
    assert_eq!(session.first_wallet_index(), 1);
}

#[test]
fn every_position_has_an_address_and_empty_ones_get_the_pads() {
    let mut session = session();
    let imported: Address = session
        .import_key(&IMPORTED)
        .unwrap()
        .key
        .address
        .parse()
        .unwrap();
    let watched = Address::repeat_byte(0x42);
    let list = WalletList::decode(&list_bytes(
        3,
        &[
            (1, 0, 0, derived(&session, 0), "Main"),
            (1, 2, 1, derived(&session, 2), "Wallet 2"),
            (2, 0, 2, imported, "Imported 1"),
            (3, 0, 3, watched, "Watched 1"),
        ],
    ))
    .unwrap();
    let addresses = session.wallet_addresses(&list).unwrap();
    assert_eq!(addresses.len(), MAX_WALLETS);
    assert_eq!(
        addresses[..4],
        [
            derived(&session, 0),
            derived(&session, 2),
            imported,
            watched
        ]
    );
    for position in 4..8u8 {
        assert_eq!(
            addresses[usize::from(position)],
            pad_wallet_address(position)
        );
    }
}

#[test]
fn a_stored_address_that_is_not_its_keys_is_unreadable() {
    let mut session = session();
    let imported: Address = session
        .import_key(&IMPORTED)
        .unwrap()
        .key
        .address
        .parse()
        .unwrap();
    let wrong_derived =
        WalletList::decode(&list_bytes(2, &[(1, 1, 0, derived(&session, 0), "Main")])).unwrap();
    assert_eq!(
        session.wallet_addresses(&wrong_derived),
        Err(WalletError::Unreadable)
    );
    let wrong_import = WalletList::decode(&list_bytes(
        1,
        &[
            (1, 0, 0, derived(&session, 0), "Main"),
            (2, 0, 1, Address::repeat_byte(9), "Imported 1"),
        ],
    ))
    .unwrap();
    assert_eq!(
        session.wallet_addresses(&wrong_import),
        Err(WalletError::Unreadable)
    );
    let empty_slot = WalletList::decode(&list_bytes(
        1,
        &[
            (1, 0, 0, derived(&session, 0), "Main"),
            (2, 5, 1, imported, "Imported 1"),
        ],
    ))
    .unwrap();
    assert_eq!(
        session.wallet_addresses(&empty_slot),
        Err(WalletError::Unreadable)
    );
}

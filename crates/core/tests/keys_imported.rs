#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! Imported keys: at most eight per slot, in stable positions, persisted through re-sealing.

mod keys_support;

use keys_support::*;
use vigil_core::derivation::Entropy;
use vigil_core::keys::{KeyError, Session, unlock};

const ABANDON: &str =
    "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

fn session(hardware: &TestHardware) -> (Session, Vec<u8>) {
    let provisioned = provisioned(hardware);
    let session = unlock(PASSWORD, &provisioned.slot_a, &provisioned.slot_b, hardware).unwrap();
    (session, provisioned.slot_b)
}

fn key(byte: u8) -> [u8; 32] {
    let mut key = [byte; 32];
    key[0] = 1;
    key
}

#[test]
fn an_imported_key_gets_the_first_free_position_and_its_address() {
    let hardware = TestHardware::android();
    let (mut session, _) = session(&hardware);
    // The well-known first test account is this wallet's own account 0.
    assert_eq!(
        session
            .import_key(&alloy_primitives::hex!(
                "ac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
            ))
            .err(),
        Some(KeyError::OwnKey)
    );
    let imported = session
        .import_key(&alloy_primitives::hex!(
            "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"
        ))
        .unwrap();
    assert_eq!(imported.key.slot, 0);
    assert_eq!(
        imported.key.address,
        "0x2c7536E3605D9C16a7a3D7b1898e529396a65c23"
    );
    assert_eq!(session.imported_keys().unwrap(), vec![imported.key]);
}

#[test]
fn invalid_scalars_and_wrong_lengths_are_rejected() {
    let hardware = TestHardware::android();
    let (mut session, _) = session(&hardware);
    let order =
        alloy_primitives::hex!("fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141");
    for bad in [
        &[0u8; 32][..],
        &order,
        &[0xff; 32],
        &[1u8; 31],
        &[1u8; 33],
        &[],
    ] {
        assert_eq!(
            session.import_key(bad).err(),
            Some(KeyError::InvalidKey),
            "{} bytes",
            bad.len()
        );
    }
    assert!(session.imported_keys().unwrap().is_empty());
}

#[test]
fn the_same_key_cannot_be_imported_twice() {
    let hardware = TestHardware::android();
    let (mut session, _) = session(&hardware);
    session.import_key(&key(5)).unwrap();
    assert_eq!(
        session.import_key(&key(5)).err(),
        Some(KeyError::DuplicateKey)
    );
    assert_eq!(session.imported_keys().unwrap().len(), 1);
}

#[test]
fn a_slot_holds_eight_keys_and_not_a_ninth() {
    let hardware = TestHardware::android();
    let (mut session, _) = session(&hardware);
    for n in 0..8u8 {
        assert_eq!(session.import_key(&key(n + 2)).unwrap().key.slot, n);
    }
    assert_eq!(
        session.import_key(&key(99)).err(),
        Some(KeyError::ImportSlotsFull)
    );
    assert_eq!(session.imported_keys().unwrap().len(), 8);
}

#[test]
fn positions_stay_stable_when_a_key_is_removed() {
    let hardware = TestHardware::android();
    let (mut session, _) = session(&hardware);
    let imported: Vec<_> = (2..6u8)
        .map(|n| session.import_key(&key(n)).unwrap().key)
        .collect();
    session.remove_imported_key(1, PASSWORD, &hardware).unwrap();
    let listed = session.imported_keys().unwrap();
    assert_eq!(
        listed,
        vec![
            imported[0].clone(),
            imported[2].clone(),
            imported[3].clone()
        ]
    );
    // The freed position is reused, the others are untouched.
    let added = session.import_key(&key(77)).unwrap().key;
    assert_eq!(added.slot, 1);
    assert_eq!(session.imported_keys().unwrap().len(), 4);
}

#[test]
fn removing_needs_the_password_and_a_key_that_exists() {
    let hardware = TestHardware::android();
    let (mut session, _) = session(&hardware);
    session.import_key(&key(2)).unwrap();
    assert_eq!(
        session.remove_imported_key(0, b"000000", &hardware).err(),
        Some(KeyError::WrongPin)
    );
    assert_eq!(
        session.imported_keys().unwrap().len(),
        1,
        "a wrong password removes nothing"
    );
    assert_eq!(
        session.remove_imported_key(1, PASSWORD, &hardware).err(),
        Some(KeyError::IndexOutOfRange)
    );
    assert_eq!(
        session.remove_imported_key(8, PASSWORD, &hardware).err(),
        Some(KeyError::IndexOutOfRange)
    );
    session.remove_imported_key(0, PASSWORD, &hardware).unwrap();
    assert!(session.imported_keys().unwrap().is_empty());
}

#[test]
fn imported_keys_survive_resealing_and_unlocking() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    session.import_key(&key(2)).unwrap();
    session.import_key(&key(3)).unwrap();
    let blob = session.remove_imported_key(0, PASSWORD, &hardware).unwrap();
    let reopened = unlock(PASSWORD, &blob, &provisioned.slot_b, &hardware).unwrap();
    assert_eq!(
        reopened.imported_keys().unwrap(),
        session.imported_keys().unwrap()
    );
    assert_eq!(reopened.imported_keys().unwrap()[0].slot, 1);
}

#[test]
fn only_the_first_account_of_another_phrase_is_imported() {
    let hardware = TestHardware::android();
    let (mut session, _) = session(&hardware);
    let other = Entropy::from_mnemonic(ABANDON).unwrap();
    let imported = session.import_key_from_seed(&other).unwrap();
    assert_eq!(
        imported.key.address,
        "0x9858EfFD232B4033E47d90003D41EC34EcaEda94"
    );
    assert_eq!(
        session.import_key_from_seed(&other).err(),
        Some(KeyError::DuplicateKey)
    );
}

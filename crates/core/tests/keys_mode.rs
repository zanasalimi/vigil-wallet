#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The install mode is chosen once, when the slots are first written, and both personas share it.

mod keys_support;

use keys_support::*;
use vigil_core::keys::{DEVICE_FLOOR, KeyError, SlotId, SlotMode, provision, unlock};

fn guardian_install() -> (TestHardware, vigil_core::keys::Provisioned) {
    let hardware = TestHardware::android();
    let provisioned = provision(
        &entropy(),
        SlotMode::Guardian,
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    (hardware, provisioned)
}

#[test]
fn a_wallet_install_opens_in_wallet_mode() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    assert_eq!(session.mode(), SlotMode::Wallet);
}

#[test]
fn a_guardian_install_opens_in_guardian_mode() {
    let (hardware, provisioned) = guardian_install();
    let session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    assert_eq!(session.slot(), SlotId::A);
    assert_eq!(session.mode(), SlotMode::Guardian);
}

#[test]
fn the_decoy_of_a_guardian_install_is_a_guardian_too() {
    let (hardware, provisioned) = guardian_install();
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
    assert_eq!(decoy.slot(), SlotId::B);
    assert_eq!(decoy.mode(), SlotMode::Guardian);
}

#[test]
fn the_decoy_of_a_wallet_install_is_a_wallet_too() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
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
    assert_eq!(decoy.mode(), SlotMode::Wallet);
}

#[test]
fn the_mode_survives_every_reseal() {
    let (hardware, provisioned) = guardian_install();
    let mut session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let changed = session
        .change_password(
            Some(PASSWORD),
            b"lantern mosaic 9071",
            &provisioned.slot_b,
            &hardware,
        )
        .unwrap();
    let reopened = unlock(
        b"lantern mosaic 9071",
        &changed,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    assert_eq!(reopened.mode(), SlotMode::Guardian);
}

#[test]
fn a_guardian_holds_only_its_own_key() {
    let (hardware, provisioned) = guardian_install();
    let mut session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    assert_eq!(
        session.import_key(&[7; 32]).err(),
        Some(KeyError::NotAvailable)
    );
}

#[test]
fn a_wallet_install_can_still_import_keys() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    assert!(session.import_key(&[7; 32]).is_ok());
}

#[test]
fn provisioning_costs_the_same_in_either_mode() {
    let wallet_hardware = TestHardware::android();
    let wallet = provisioned(&wallet_hardware);
    let (guardian_hardware, guardian) = guardian_install();
    assert_eq!(wallet_hardware.calls(), guardian_hardware.calls());
    assert_eq!(wallet.slot_a.len(), guardian.slot_a.len());
    assert_eq!(wallet.slot_b.len(), guardian.slot_b.len());
    assert_eq!(wallet.store_a.len(), guardian.store_a.len());
}

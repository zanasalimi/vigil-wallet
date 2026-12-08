#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! Provisioning, unlocking and everything that re-seals a slot.

mod keys_support;

use keys_support::*;
use vigil_core::derivation::Entropy;
use vigil_core::keys::{
    DEVICE_FLOOR, KdfParams, KeyError, Provisioned, SLOT_BLOB_LEN, STORE_BLOB_LEN, SlotId,
    SlotMode, UnlockError, provision, unlock, unlock_with_keys,
};

fn open(
    hardware: &TestHardware,
    provisioned: &Provisioned,
    pin: &[u8],
) -> Result<vigil_core::keys::Session, UnlockError> {
    unlock(pin, &provisioned.slot_a, &provisioned.slot_b, hardware)
}

#[test]
fn provisioning_produces_fixed_size_blobs() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    assert_eq!(provisioned.slot_a.len(), SLOT_BLOB_LEN);
    assert_eq!(provisioned.slot_b.len(), SLOT_BLOB_LEN);
    assert_eq!(provisioned.store_a.len(), STORE_BLOB_LEN);
    assert_eq!(provisioned.store_b.len(), STORE_BLOB_LEN);
    assert_eq!(provisioned.filter.len(), 4096);
    assert_ne!(provisioned.install_salt, [0u8; 32]);
}

#[test]
fn the_pin_opens_slot_a_with_the_real_wallet_on_both_platforms() {
    for hardware in [TestHardware::android(), TestHardware::ios()] {
        let provisioned = provisioned(&hardware);
        let session = open(&hardware, &provisioned, PIN).unwrap();
        assert_eq!(session.slot(), SlotId::A);
        assert_eq!(session.address(0).unwrap(), TEST_JUNK_ADDRESS_0);
    }
}

#[test]
fn a_blob_provisioned_for_one_platform_does_not_open_on_the_other() {
    let android = TestHardware::android();
    let ios = TestHardware::ios();
    let provisioned = provisioned(&android);
    assert_eq!(
        open(&ios, &provisioned, PIN).err(),
        Some(UnlockError::WrongPin)
    );
}

#[test]
fn a_wrong_pin_opens_nothing_and_the_decoy_slot_has_no_pin_yet() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    for pin in [&b"123457"[..], b"000000", b"", b"a much longer passcode"] {
        assert_eq!(
            open(&hardware, &provisioned, pin).err(),
            Some(UnlockError::WrongPin)
        );
    }
}

#[test]
fn provisioning_refuses_bad_input() {
    let hardware = TestHardware::android();
    let go = |pin: &[u8], params: &KdfParams, a: Option<&[u8]>, b: Option<&[u8]>| {
        provision(&entropy(), SlotMode::Wallet, pin, params, a, b, &hardware).err()
    };
    assert_eq!(
        go(b"12345", &DEVICE_FLOOR, None, None),
        Some(KeyError::InvalidPin)
    );
    assert_eq!(
        go(
            PIN,
            &KdfParams {
                memory_kib: 65_535,
                ..DEVICE_FLOOR
            },
            None,
            None
        ),
        Some(KeyError::InvalidParams)
    );
    assert_eq!(
        go(
            PIN,
            &KdfParams {
                memory_kib: 2_000_000,
                ..DEVICE_FLOOR
            },
            None,
            None
        ),
        Some(KeyError::InvalidParams)
    );
    let presence = PresenceDevice::new(1).public();
    assert_eq!(
        go(PIN, &DEVICE_FLOOR, Some(&presence), None),
        Some(KeyError::InvalidPresenceKey)
    );
    assert_eq!(
        go(PIN, &DEVICE_FLOOR, None, Some(&presence)),
        Some(KeyError::InvalidPresenceKey)
    );
    assert_eq!(
        go(PIN, &DEVICE_FLOOR, Some(&presence), Some(&[4u8; 65])),
        Some(KeyError::InvalidPresenceKey)
    );
    assert_eq!(
        go(PIN, &DEVICE_FLOOR, Some(&presence), Some(&presence[..64])),
        Some(KeyError::InvalidPresenceKey)
    );
    assert_eq!(
        hardware.calls().len(),
        0,
        "validation happens before any hardware call"
    );
}

#[test]
fn presence_keys_are_sealed_into_their_own_slots() {
    let hardware = TestHardware::android();
    let (a, b) = (PresenceDevice::new(1), PresenceDevice::new(2));
    let provisioned = provision(
        &entropy(),
        SlotMode::Wallet,
        PIN,
        &DEVICE_FLOOR,
        Some(&a.public()),
        Some(&b.public()),
        &hardware,
    )
    .unwrap();
    let session = open(&hardware, &provisioned, PIN).unwrap();
    assert_eq!(session.presence_key(), Some(a.public()));
    let bare = open(&hardware, &self::provisioned(&hardware), PIN).unwrap();
    assert_eq!(bare.presence_key(), None);
}

#[test]
fn the_decoy_opens_under_its_own_pin_and_derives_from_the_one_way_entropy() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let real = open(&hardware, &provisioned, PIN).unwrap();
    let sealed = real.seal_decoy(DURESS_PIN, None, &hardware).unwrap();

    let decoy = unlock(DURESS_PIN, &provisioned.slot_a, &sealed.slot, &hardware).unwrap();
    assert_eq!(decoy.slot(), SlotId::B);
    let expected = entropy()
        .decoy()
        .unwrap()
        .wallet()
        .address(0)
        .unwrap()
        .to_checksum(None);
    assert_eq!(decoy.address(0).unwrap(), expected);
    assert_ne!(decoy.address(0).unwrap(), TEST_JUNK_ADDRESS_0);

    // The real PIN still opens the real wallet beside the new decoy slot.
    let again = unlock(PIN, &provisioned.slot_a, &sealed.slot, &hardware).unwrap();
    assert_eq!(again.slot(), SlotId::A);
    assert_eq!(again.address(0).unwrap(), TEST_JUNK_ADDRESS_0);
}

#[test]
fn the_decoy_cannot_set_up_a_decoy_and_refuses_its_own_pin() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let real = open(&hardware, &provisioned, PIN).unwrap();
    assert_eq!(
        real.seal_decoy(PIN, None, &hardware).err(),
        Some(KeyError::PinsEqual)
    );
    assert_eq!(
        real.seal_decoy(b"abc", None, &hardware).err(),
        Some(KeyError::InvalidPin)
    );
    assert_eq!(
        real.seal_decoy(DURESS_PIN, Some(&[1; 65]), &hardware).err(),
        Some(KeyError::InvalidPresenceKey)
    );
    let sealed = real.seal_decoy(DURESS_PIN, None, &hardware).unwrap();
    let decoy = unlock(DURESS_PIN, &provisioned.slot_a, &sealed.slot, &hardware).unwrap();
    assert_eq!(
        decoy.seal_decoy(b"111111", None, &hardware).err(),
        Some(KeyError::NotAvailable)
    );
}

#[test]
fn changing_the_pin_reseals_under_a_fresh_salt_and_the_old_pin_stops_working() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut session = open(&hardware, &provisioned, PIN).unwrap();
    let blob = session
        .change_pin(b"482913", &provisioned.slot_b, &hardware)
        .unwrap();
    assert_eq!(blob.len(), SLOT_BLOB_LEN);
    assert_ne!(blob[5..21], provisioned.slot_a[5..21], "new salt");

    assert_eq!(
        unlock(PIN, &blob, &provisioned.slot_b, &hardware).err(),
        Some(UnlockError::WrongPin)
    );
    let reopened = unlock(b"482913", &blob, &provisioned.slot_b, &hardware).unwrap();
    assert_eq!(reopened.address(0).unwrap(), TEST_JUNK_ADDRESS_0);
}

#[test]
fn a_new_pin_that_opens_the_other_slot_is_refused_from_either_side() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut real = open(&hardware, &provisioned, PIN).unwrap();
    let sealed = real.seal_decoy(DURESS_PIN, None, &hardware).unwrap();
    assert_eq!(
        real.change_pin(DURESS_PIN, &sealed.slot, &hardware).err(),
        Some(KeyError::PinsEqual)
    );
    let mut decoy = unlock(DURESS_PIN, &provisioned.slot_a, &sealed.slot, &hardware).unwrap();
    assert_eq!(
        decoy.change_pin(PIN, &provisioned.slot_a, &hardware).err(),
        Some(KeyError::PinsEqual)
    );
    assert_eq!(
        decoy
            .change_pin(b"12", &provisioned.slot_a, &hardware)
            .err(),
        Some(KeyError::InvalidPin)
    );
    assert_eq!(
        decoy
            .change_pin(b"777777", &provisioned.slot_a[..100], &hardware)
            .err(),
        Some(KeyError::Corrupted)
    );
    assert!(
        decoy
            .change_pin(b"777777", &provisioned.slot_a, &hardware)
            .is_ok()
    );
}

#[test]
fn every_pin_check_needs_the_right_pin() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut session = open(&hardware, &provisioned, PIN).unwrap();
    assert_eq!(
        session.reveal_seed(b"111111", &hardware).err(),
        Some(KeyError::WrongPin)
    );
    assert_eq!(
        session
            .replace_presence_key(b"111111", None, &hardware)
            .err(),
        Some(KeyError::WrongPin)
    );
    assert_eq!(
        session.remove_imported_key(0, b"111111", &hardware).err(),
        Some(KeyError::WrongPin)
    );
}

#[test]
fn the_revealed_seed_is_the_slots_own_entropy_as_word_indices() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let real = open(&hardware, &provisioned, PIN).unwrap();
    let indices = real.reveal_seed(PIN, &hardware).unwrap();
    assert_eq!(indices.len(), 24);
    assert_eq!(
        Entropy::from_word_indices(&indices).unwrap().as_bytes(),
        entropy().as_bytes()
    );

    let sealed = real.seal_decoy(DURESS_PIN, None, &hardware).unwrap();
    let decoy = unlock(DURESS_PIN, &provisioned.slot_a, &sealed.slot, &hardware).unwrap();
    let decoy_indices = decoy.reveal_seed(DURESS_PIN, &hardware).unwrap();
    assert_eq!(
        Entropy::from_word_indices(&decoy_indices)
            .unwrap()
            .as_bytes(),
        entropy().decoy().unwrap().as_bytes()
    );
}

#[test]
fn a_presence_key_can_be_replaced_and_removed_with_the_pin() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut session = open(&hardware, &provisioned, PIN).unwrap();
    let device = PresenceDevice::new(9);
    let blob = session
        .replace_presence_key(PIN, Some(&device.public()), &hardware)
        .unwrap();
    assert_eq!(session.presence_key(), Some(device.public()));
    let reopened = unlock(PIN, &blob, &provisioned.slot_b, &hardware).unwrap();
    assert_eq!(reopened.presence_key(), Some(device.public()));

    assert_eq!(
        session
            .replace_presence_key(PIN, Some(&[0; 65]), &hardware)
            .err(),
        Some(KeyError::InvalidPresenceKey)
    );
    let blob = session.replace_presence_key(PIN, None, &hardware).unwrap();
    assert_eq!(
        unlock(PIN, &blob, &provisioned.slot_b, &hardware)
            .unwrap()
            .presence_key(),
        None
    );
}

#[test]
fn the_persona_store_round_trips_and_belongs_to_its_slot() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let session = open(&hardware, &provisioned, PIN).unwrap();
    assert_eq!(
        session.store_open(&provisioned.store_a).unwrap().as_slice(),
        [0xa0]
    );
    let sealed = session.store_seal(b"\xa1\x61a\x01").unwrap();
    assert_eq!(sealed.len(), STORE_BLOB_LEN);
    assert_eq!(
        session.store_open(&sealed).unwrap().as_slice(),
        b"\xa1\x61a\x01"
    );
    assert_eq!(
        session.store_open(&provisioned.store_b).err(),
        Some(KeyError::Corrupted)
    );
}

#[test]
fn biometric_keys_open_the_enrolled_slot() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let session = open(&hardware, &provisioned, PIN).unwrap();
    let key_a = session.biometric_key();
    let unenrolled = [0x5a; 32];
    let opened = unlock_with_keys(
        &key_a,
        &unenrolled,
        &provisioned.slot_a,
        &provisioned.slot_b,
    )
    .unwrap();
    assert_eq!(opened.slot(), SlotId::A);
    assert_eq!(opened.address(0).unwrap(), TEST_JUNK_ADDRESS_0);
    assert_eq!(
        unlock_with_keys(
            &unenrolled,
            &unenrolled,
            &provisioned.slot_a,
            &provisioned.slot_b
        )
        .err(),
        Some(UnlockError::WrongPin)
    );
    assert_eq!(
        unlock_with_keys(
            &key_a[..31],
            &unenrolled,
            &provisioned.slot_a,
            &provisioned.slot_b
        )
        .err(),
        Some(UnlockError::WrongPin)
    );
}

#[test]
fn unreadable_blobs_are_corrupted_and_hardware_failures_are_reported() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut bad_version = provisioned.slot_a.clone();
    bad_version[4] = 2;
    let mut bad_params = provisioned.slot_a.clone();
    bad_params[21..25].copy_from_slice(&1000u32.to_be_bytes());
    assert_eq!(
        unlock(PIN, &bad_version, &provisioned.slot_b, &hardware).err(),
        Some(UnlockError::UnsupportedVersion)
    );
    assert_eq!(
        unlock(PIN, &bad_params, &provisioned.slot_b, &hardware).err(),
        Some(UnlockError::Corrupted)
    );
    assert_eq!(
        unlock(
            PIN,
            &provisioned.slot_a[1..],
            &provisioned.slot_b,
            &hardware
        )
        .err(),
        Some(UnlockError::Corrupted)
    );
    let mut flipped = provisioned.slot_a.clone();
    flipped[300] ^= 1;
    assert_eq!(
        unlock(PIN, &flipped, &provisioned.slot_b, &hardware).err(),
        Some(UnlockError::WrongPin)
    );

    hardware
        .fail
        .store(true, std::sync::atomic::Ordering::SeqCst);
    assert_eq!(
        open(&hardware, &provisioned, PIN).err(),
        Some(UnlockError::Hardware)
    );
    assert_eq!(
        provision(
            &entropy(),
            SlotMode::Wallet,
            PIN,
            &DEVICE_FLOOR,
            None,
            None,
            &hardware
        )
        .err(),
        Some(KeyError::Hardware)
    );
}

#[test]
fn account_indexes_stop_at_two_to_the_31() {
    let hardware = TestHardware::android();
    let session = open(&hardware, &provisioned(&hardware), PIN).unwrap();
    assert!(session.address((1 << 31) - 1).is_ok());
    assert_eq!(
        session.address(1 << 31).err(),
        Some(KeyError::IndexOutOfRange)
    );
    assert_eq!(
        session.address(1).unwrap(),
        "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"
    );
}

#[test]
fn provisioning_twice_gives_unrelated_ciphertexts_and_salts() {
    let hardware = TestHardware::android();
    let first = provisioned(&hardware);
    let second = self::provisioned(&hardware);
    assert_ne!(first.slot_a, second.slot_a);
    assert_ne!(first.slot_a[5..21], second.slot_a[5..21]);
    assert_ne!(first.install_salt, second.install_salt);
    assert_ne!(first.filter, second.filter);
}

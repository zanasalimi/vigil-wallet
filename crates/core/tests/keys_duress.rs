#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The decoy persona must look and cost the same as the real one: same sizes, same number of
//! operations, same shape of errors.

mod keys_support;

use keys_support::*;
use vigil_core::keys::{
    DEVICE_FLOOR, KeyError, Provisioned, SLOT_BLOB_LEN, STORE_BLOB_LEN, Session, SlotId, SlotMode,
    UnlockError, provision, unlock,
};

struct Setup {
    hardware: TestHardware,
    slot_a: Vec<u8>,
    slot_b: Vec<u8>,
    store_a: Vec<u8>,
    store_b: Vec<u8>,
}

fn setup(with_duress: bool, with_presence: bool) -> Setup {
    let hardware = TestHardware::android();
    let (presence_a, presence_b) = (
        PresenceDevice::new(1).public(),
        PresenceDevice::new(2).public(),
    );
    let presence = with_presence.then_some((presence_a.as_slice(), presence_b.as_slice()));
    let Provisioned {
        slot_a,
        slot_b,
        store_a,
        store_b,
        ..
    } = provision(
        &entropy(),
        SlotMode::Wallet,
        PASSWORD,
        &DEVICE_FLOOR,
        presence.map(|pair| pair.0),
        presence.map(|pair| pair.1),
        &hardware,
    )
    .unwrap();
    if !with_duress {
        return Setup {
            hardware,
            slot_a,
            slot_b,
            store_a,
            store_b,
        };
    }
    let real = unlock(PASSWORD, &slot_a, &slot_b, &hardware).unwrap();
    let sealed = real
        .seal_other(
            Some(PASSWORD),
            SECOND_PASSWORD,
            presence.map(|pair| pair.1),
            &hardware,
        )
        .unwrap();
    Setup {
        hardware,
        slot_a,
        slot_b: sealed.slot,
        store_a,
        store_b: sealed.store,
    }
}

impl Setup {
    fn open(&self, password: &[u8]) -> Result<Session, UnlockError> {
        unlock(password, &self.slot_a, &self.slot_b, &self.hardware)
    }
}

#[test]
fn unlocking_either_persona_or_failing_costs_the_same_hardware_operations() {
    let setup = setup(true, true);
    let mut shapes = Vec::new();
    for password in [PASSWORD, SECOND_PASSWORD, b"000000", b"another passcode"] {
        setup.hardware.reset();
        let _ = setup.open(password);
        shapes.push(setup.hardware.calls());
    }
    assert_eq!(shapes[0], vec![(SlotId::A, 32), (SlotId::B, 32)]);
    assert!(shapes.iter().all(|calls| *calls == shapes[0]), "{shapes:?}");
}

#[test]
fn the_same_holds_on_ios_where_the_enclave_gets_a_curve_point() {
    let hardware = TestHardware::ios();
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
    for password in [PASSWORD, &b"000000"[..]] {
        hardware.reset();
        let _ = unlock(
            password,
            &provisioned.slot_a,
            &provisioned.slot_b,
            &hardware,
        );
        assert_eq!(hardware.calls(), vec![(SlotId::A, 65), (SlotId::B, 65)]);
    }
}

#[test]
fn stored_sizes_do_not_depend_on_duress_or_presence_configuration() {
    for (duress, presence) in [(false, false), (true, false), (false, true), (true, true)] {
        let setup = setup(duress, presence);
        assert_eq!(setup.slot_a.len(), SLOT_BLOB_LEN);
        assert_eq!(setup.slot_b.len(), SLOT_BLOB_LEN);
        assert_eq!(setup.store_a.len(), STORE_BLOB_LEN);
        assert_eq!(setup.store_b.len(), STORE_BLOB_LEN);
    }
}

#[test]
fn writes_from_either_persona_produce_blobs_of_identical_length() {
    let setup = setup(true, true);
    let (mut real, mut decoy) = (
        setup.open(PASSWORD).unwrap(),
        setup.open(SECOND_PASSWORD).unwrap(),
    );
    let device = PresenceDevice::new(5).public();
    let mut lengths = [Vec::new(), Vec::new()];
    for (session, out) in [&mut real, &mut decoy].into_iter().zip(&mut lengths) {
        let own = if session.slot() == SlotId::A {
            PASSWORD
        } else {
            SECOND_PASSWORD
        };
        out.push(session.import_key(&[0x22; 32]).unwrap().slot_blob.len());
        out.push(
            session
                .replace_presence_key(own, Some(&device), &setup.hardware)
                .unwrap()
                .len(),
        );
        out.push(
            session
                .change_password(
                    Some(own),
                    b"lantern mosaic 9071",
                    if session.slot() == SlotId::A {
                        &setup.slot_b
                    } else {
                        &setup.slot_a
                    },
                    &setup.hardware,
                )
                .unwrap()
                .len(),
        );
        out.push(session.store_seal(b"\xa0").unwrap().len());
        out.push(session.store_seal(&[0u8; 50_000]).unwrap().len());
    }
    assert_eq!(lengths[0], lengths[1]);
    assert_eq!(lengths[0], [582, 582, 582, STORE_BLOB_LEN, STORE_BLOB_LEN]);
}

#[test]
fn both_personas_answer_the_same_calls_with_the_same_kinds_of_result() {
    let setup = setup(true, false);
    for (password, wrong) in [(PASSWORD, SECOND_PASSWORD), (SECOND_PASSWORD, PASSWORD)] {
        let mut session = setup.open(password).unwrap();
        assert_eq!(
            session.reveal_seed(wrong, &setup.hardware).err(),
            Some(KeyError::WrongPin)
        );
        assert_eq!(
            session
                .reveal_seed(password, &setup.hardware)
                .unwrap()
                .len(),
            24
        );
        assert_eq!(session.imported_keys().unwrap(), vec![]);
        assert!(session.address(0).is_ok());
        assert_eq!(
            session
                .remove_imported_key(3, password, &setup.hardware)
                .err(),
            Some(KeyError::IndexOutOfRange)
        );
        assert!(session.import_key(&[7; 32]).is_ok());
    }
}

#[test]
fn a_password_check_in_the_decoy_costs_one_derivation_like_in_the_real_slot() {
    let setup = setup(true, false);
    for (password, slot) in [(PASSWORD, SlotId::A), (SECOND_PASSWORD, SlotId::B)] {
        let session = setup.open(password).unwrap();
        setup.hardware.reset();
        session.reveal_seed(password, &setup.hardware).unwrap();
        assert_eq!(setup.hardware.calls(), vec![(slot, 32)]);
    }
}

#[test]
fn the_decoy_slot_blob_changes_on_every_unlock_free_write_like_the_real_one() {
    let setup = setup(true, false);
    for password in [PASSWORD, SECOND_PASSWORD] {
        let mut session = setup.open(password).unwrap();
        let first = session.import_key(&[9; 32]).unwrap().slot_blob;
        let second = session
            .remove_imported_key(0, password, &setup.hardware)
            .unwrap();
        assert_ne!(first[54..], second[54..]);
        assert_eq!(first[..54].len(), second[..54].len());
    }
}

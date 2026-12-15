#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! Properties of the sealed formats: round trips, constant sizes and wrong keys.

mod keys_support;

use keys_support::*;
use proptest::prelude::*;
use vigil_core::keys::{
    DEVICE_FLOOR, KeyError, SLOT_BLOB_LEN, STORE_BLOB_LEN, SlotId, SlotMode, UnlockError,
    provision, unlock, validate_for_set,
};

/// Passwords a user could set: Latin, Persian and spaces, then whatever the rules accept.
fn passwords() -> impl Strategy<Value = Vec<u8>> {
    "[a-zA-Z0-9 \u{6f0}-\u{6f9}\u{622}-\u{64a}]{10,40}"
        .prop_map(String::into_bytes)
        .prop_filter("a password the rules accept", |password| {
            validate_for_set(password).is_ok()
        })
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 6, ..ProptestConfig::default() })]

    #[test]
    fn any_valid_password_round_trips_and_any_other_fails(password in passwords(), other in passwords()) {
        let hardware = TestHardware::android();
        let provisioned = provision(&entropy(), SlotMode::Wallet, &password, &DEVICE_FLOOR, None, None, &hardware).unwrap();
        prop_assert_eq!(provisioned.slot_a.len(), SLOT_BLOB_LEN);
        let session = unlock(&password, &provisioned.slot_a, &provisioned.slot_b, &hardware).unwrap();
        prop_assert_eq!(session.slot(), SlotId::A);
        if other != password {
            prop_assert_eq!(
                unlock(&other, &provisioned.slot_a, &provisioned.slot_b, &hardware).err(),
                Some(UnlockError::WrongPin)
            );
        }
    }

    #[test]
    fn the_slot_blob_size_is_constant_whatever_the_slot_holds(count in 0usize..=8, with_presence in any::<bool>()) {
        let hardware = TestHardware::android();
        let presence = PresenceDevice::new(3).public();
        let provisioned = provision(
            &entropy(), SlotMode::Wallet, PASSWORD, &DEVICE_FLOOR,
            with_presence.then_some(presence.as_slice()),
            with_presence.then_some(presence.as_slice()),
            &hardware,
        ).unwrap();
        let mut session = unlock(PASSWORD, &provisioned.slot_a, &provisioned.slot_b, &hardware).unwrap();
        let mut blob = provisioned.slot_a.clone();
        for n in 0..count {
            let key = [u8::try_from(n).unwrap() + 2; 32];
            blob = session.import_key(&key).unwrap().slot_blob;
            prop_assert_eq!(blob.len(), SLOT_BLOB_LEN);
        }
        let reopened = unlock(PASSWORD, &blob, &provisioned.slot_b, &hardware).unwrap();
        prop_assert_eq!(reopened.imported_keys().unwrap().len(), count);
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 12, ..ProptestConfig::default() })]

    #[test]
    fn stores_round_trip_at_a_constant_size(document in proptest::collection::vec(any::<u8>(), 0..8192)) {
        let hardware = TestHardware::android();
        let provisioned = provisioned(&hardware);
        let session = unlock(PASSWORD, &provisioned.slot_a, &provisioned.slot_b, &hardware).unwrap();
        let sealed = session.store_seal(&document).unwrap();
        prop_assert_eq!(sealed.len(), STORE_BLOB_LEN);
        let opened = session.store_open(&sealed).unwrap();
        prop_assert_eq!(opened.as_slice(), document.as_slice());
    }

    #[test]
    fn any_flipped_bit_in_a_store_is_detected(position in 0..STORE_BLOB_LEN, bit in 0u8..8) {
        let hardware = TestHardware::android();
        let provisioned = provisioned(&hardware);
        let session = unlock(PASSWORD, &provisioned.slot_a, &provisioned.slot_b, &hardware).unwrap();
        let mut sealed = session.store_seal(b"\xa0").unwrap();
        sealed[position] ^= 1 << bit;
        prop_assert_eq!(session.store_open(&sealed).err(), Some(KeyError::Corrupted));
    }
}

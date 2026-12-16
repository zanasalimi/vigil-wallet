#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The encrypted backup: two fixed-size sections, one per persona, never cross-readable.

mod keys_support;

use keys_support::*;
use vigil_core::keys::{
    BACKUP_FILE_LEN, BACKUP_FLOOR, BackupError, DEVICE_FLOOR, KeyError, STORE_BLOB_LEN, Session,
    open_backup, restore, unlock,
};
use vigil_core::wallets::LIST_LEN;

const PASSPHRASE: &[u8] = b"k9#Lm2$vQx7!pR4z";
const DURESS_PASSPHRASE: &[u8] = b"Tq5&zW1^nB8*cD3y";

struct World {
    hardware: TestHardware,
    session: Session,
    slot_a: Vec<u8>,
    slot_b: Vec<u8>,
    store: Vec<u8>,
}

fn world() -> World {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    World {
        hardware,
        session,
        slot_a: provisioned.slot_a,
        slot_b: provisioned.slot_b,
        store: provisioned.store_a,
    }
}

fn store_with_lists(world: &World) -> Vec<u8> {
    world
        .session
        .store_seal(&native_store_document(CONTACTS))
        .unwrap()
}

#[test]
fn a_new_backup_is_the_documented_size_and_opens_with_its_passphrase() {
    let mut world = world();
    let store = store_with_lists(&world);
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    assert_eq!(BACKUP_FILE_LEN, 65_663);
    assert_eq!(written.file.len(), 65_663);
    assert_eq!(&written.file[..6], b"VGBK\x01\x01");

    let opened = open_backup(&written.file, PASSPHRASE).unwrap();
    // The file never says which section holds what; the slot remembers.
    let reopened = unlock(PASSWORD, &written.slot_blob, &world.slot_b, &world.hardware).unwrap();
    assert_eq!(reopened.address(0).unwrap(), TEST_JUNK_ADDRESS_0);
    drop(opened);
}

#[test]
fn restoring_rebuilds_both_personas_and_only_the_address_book() {
    let mut world = world();
    world.session.import_key(&[0x31; 32]).unwrap();
    let store = store_with_lists(&world);
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();

    let new_hardware = TestHardware::android();
    let backup = open_backup(&written.file, PASSPHRASE).unwrap();
    let restored = restore(
        &backup,
        b"lantern mosaic 9071",
        &DEVICE_FLOOR,
        None,
        None,
        &new_hardware,
    )
    .unwrap();
    let session = unlock(
        b"lantern mosaic 9071",
        &restored.slot_a,
        &restored.slot_b,
        &new_hardware,
    )
    .unwrap();
    assert_eq!(session.address(0).unwrap(), TEST_JUNK_ADDRESS_0);
    assert_eq!(session.imported_keys().unwrap().len(), 1);

    let document: serde_json::Value =
        serde_json::from_slice(&session.store_open(&restored.store_a).unwrap()).unwrap();
    assert_eq!(
        document["persona"]
            .as_object()
            .unwrap()
            .keys()
            .collect::<Vec<_>>(),
        ["contacts"]
    );

    // The decoy is rebuilt from the same entropy, with empty lists.
    assert_eq!(restored.store_b.len(), STORE_BLOB_LEN);
    let decoy_password = session
        .seal_other(
            Some(b"lantern mosaic 9071"),
            SECOND_PASSWORD,
            None,
            &new_hardware,
        )
        .unwrap();
    let decoy = unlock(
        SECOND_PASSWORD,
        &restored.slot_a,
        &decoy_password.slot,
        &new_hardware,
    )
    .unwrap();
    assert_ne!(decoy.address(0).unwrap(), TEST_JUNK_ADDRESS_0);
}

#[test]
fn the_restored_slot_keeps_the_section_link_so_later_writes_update_the_same_file() {
    let mut world = world();
    let store = store_with_lists(&world);
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();

    let hardware = TestHardware::android();
    let backup = open_backup(&written.file, PASSPHRASE).unwrap();
    let restored = restore(&backup, PASSWORD, &DEVICE_FLOOR, None, None, &hardware).unwrap();
    let mut session = unlock(PASSWORD, &restored.slot_a, &restored.slot_b, &hardware).unwrap();
    session.import_key(&[0x44; 32]).unwrap();
    let updated = session
        .backup_update(&written.file, &restored.store_a, &wallets())
        .unwrap();
    assert_eq!(updated.len(), BACKUP_FILE_LEN);
    assert_ne!(updated, written.file);
    // Same passphrase, same salt: the section opens and now holds the imported key.
    let reopened = open_backup(&updated, PASSPHRASE).unwrap();
    let again = restore(&reopened, PASSWORD, &DEVICE_FLOOR, None, None, &hardware).unwrap();
    let session = unlock(PASSWORD, &again.slot_a, &again.slot_b, &hardware).unwrap();
    assert_eq!(session.imported_keys().unwrap().len(), 1);
}

#[test]
fn updating_rewrites_only_this_slots_section() {
    let mut world = world();
    let store = world.store.clone();
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    let updated = world
        .session
        .backup_update(&written.file, &store, &wallets())
        .unwrap();
    let changed: Vec<usize> = (0..2)
        .filter(|section| {
            let range = 15 + section * 32_824..15 + (section + 1) * 32_824;
            written.file[range.clone()] != updated[range]
        })
        .collect();
    assert_eq!(changed.len(), 1);
    assert_eq!(written.file[..15], updated[..15]);
}

#[test]
fn a_wrong_passphrase_a_flipped_byte_and_weakened_parameters_all_look_alike() {
    let mut world = world();
    let store = world.store.clone();
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    assert_eq!(
        open_backup(&written.file, b"wrong passphrase").err(),
        Some(BackupError::Unreadable)
    );
    assert_eq!(
        open_backup(&written.file, &[0xff, 0xfe]).err(),
        Some(BackupError::Unreadable)
    );
    // Only one section holds the persona; the other is random and survives any change. So a
    // flip at the same offset in each section breaks exactly one of the two files.
    for offset in [0usize, 20, 39, 100, 32_823] {
        let broken = [0usize, 1]
            .into_iter()
            .filter(|section| {
                let mut tampered = written.file.clone();
                tampered[15 + section * 32_824 + offset] ^= 1;
                open_backup(&tampered, PASSPHRASE).err() == Some(BackupError::Unreadable)
            })
            .count();
        assert_eq!(broken, 1, "offset {offset}");
    }
    let mut header_flipped = written.file.clone();
    header_flipped[10] ^= 1;
    assert_eq!(
        open_backup(&header_flipped, PASSPHRASE).err(),
        Some(BackupError::Unreadable)
    );
    let mut weakened = written.file.clone();
    weakened[6..10].copy_from_slice(&65_536u32.to_be_bytes());
    assert_eq!(
        open_backup(&weakened, PASSPHRASE).err(),
        Some(BackupError::Unreadable)
    );
    let mut downgraded = written.file.clone();
    downgraded[4] = 2;
    assert_eq!(
        open_backup(&downgraded, PASSPHRASE).err(),
        Some(BackupError::Unreadable)
    );
    assert_eq!(
        open_backup(&written.file[1..], PASSPHRASE).err(),
        Some(BackupError::Unreadable)
    );
}

#[test]
fn weak_passphrases_are_refused_before_any_work() {
    let mut world = world();
    let store = world.store.clone();
    for weak in [&b"short"[..], b"password1234", &[0xff; 20]] {
        world.hardware.reset();
        assert_eq!(
            world
                .session
                .backup_seal(
                    weak,
                    &BACKUP_FLOOR,
                    None,
                    &store,
                    &wallets(),
                    &world.hardware
                )
                .err(),
            Some(KeyError::WeakPassphrase)
        );
        assert!(world.hardware.calls().is_empty());
    }
}

#[test]
fn the_password_cannot_be_the_backup_passphrase() {
    let hardware = TestHardware::android();
    let strong_password = b"k9#Lm2$vQx7!pR4z";
    let provisioned = vigil_core::keys::provision(
        &entropy(),
        strong_password,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let mut session = unlock(
        strong_password,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    assert_eq!(
        session
            .backup_seal(
                strong_password,
                &BACKUP_FLOOR,
                None,
                &provisioned.store_a,
                &wallets(),
                &hardware,
            )
            .err(),
        Some(KeyError::PassphraseInUse)
    );
}

#[test]
fn parameters_below_the_backup_floor_are_refused_for_a_new_file() {
    let mut world = world();
    let store = world.store.clone();
    assert_eq!(
        world
            .session
            .backup_seal(
                PASSPHRASE,
                &DEVICE_FLOOR,
                None,
                &store,
                &wallets(),
                &world.hardware
            )
            .err(),
        Some(KeyError::InvalidParams)
    );
}

#[test]
fn the_two_personas_keep_separate_sections_and_cannot_share_a_passphrase() {
    let mut world = world();
    let store = world.store.clone();
    let real = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();

    let sealed = world
        .session
        .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &world.hardware)
        .unwrap();
    let mut decoy = unlock(
        SECOND_PASSWORD,
        &world.slot_a,
        &sealed.slot,
        &world.hardware,
    )
    .unwrap();
    // The decoy has no key for its section yet, so there is nothing to update.
    assert_eq!(
        decoy
            .backup_update(&real.file, &sealed.store, &wallets())
            .err(),
        Some(KeyError::NotAvailable)
    );
    // Its section was fixed when the decoy was sealed, so the real passphrase is simply taken.
    assert_eq!(
        decoy
            .backup_seal(
                PASSPHRASE,
                &BACKUP_FLOOR,
                Some(&real.file),
                &sealed.store,
                &wallets(),
                &world.hardware,
            )
            .err(),
        Some(KeyError::PassphraseInUse)
    );
    // A decoy that makes a new file replaces the real one; the app only offers this where the
    // persona has none of its own to keep. Here we check the file it writes is the same size.
    let decoy_file = decoy
        .backup_seal(
            DURESS_PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &sealed.store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    assert_eq!(decoy_file.file.len(), real.file.len());
    assert_eq!(
        open_backup(&decoy_file.file, PASSPHRASE).err(),
        Some(BackupError::Unreadable)
    );
    assert!(open_backup(&decoy_file.file, DURESS_PASSPHRASE).is_ok());
}

#[test]
fn a_document_that_does_not_fit_fails_instead_of_truncating() {
    let mut world = world();
    let big = world
        .session
        .store_seal(&native_store_document(&format!(
            r#"[{{"name":"{}","address":"0x1111111111111111111111111111111111111111"}}]"#,
            "n".repeat(40_000)
        )))
        .unwrap();
    assert_eq!(
        world
            .session
            .backup_seal(
                PASSPHRASE,
                &BACKUP_FLOOR,
                None,
                &big,
                &wallets(),
                &world.hardware
            )
            .err(),
        Some(KeyError::BackupTooLarge)
    );
}

#[test]
fn a_store_that_is_not_the_apps_document_cannot_be_backed_up() {
    let mut world = world();
    let not_a_map = world.session.store_seal(b"[]").unwrap();
    assert_eq!(
        world
            .session
            .backup_seal(
                PASSPHRASE,
                &BACKUP_FLOOR,
                None,
                &not_a_map,
                &wallets(),
                &world.hardware
            )
            .err(),
        Some(KeyError::Corrupted)
    );
}

/// Which of the two sections of a file differ between `before` and `after`.
fn changed_sections(before: &[u8], after: &[u8]) -> Vec<usize> {
    (0..2)
        .filter(|section| {
            let range = 15 + section * 32_824..15 + (section + 1) * 32_824;
            before[range.clone()] != after[range]
        })
        .collect()
}

fn address_in(file: &[u8], passphrase: &[u8], hardware: &TestHardware) -> String {
    let backup = open_backup(file, passphrase).unwrap();
    let restored = restore(&backup, PASSWORD, &DEVICE_FLOOR, None, None, hardware).unwrap();
    unlock(PASSWORD, &restored.slot_a, &restored.slot_b, hardware)
        .unwrap()
        .address(0)
        .unwrap()
}

// The section a persona writes is fixed when its slot is created, as the complement of the
// other's. Each case runs several times because a random choice would collide half the time.
const ROUNDS: usize = 6;

#[test]
fn the_decoy_claims_its_own_section_in_a_file_the_real_slot_created() {
    for _ in 0..ROUNDS {
        let mut world = world();
        let store = world.store.clone();
        let real = world
            .session
            .backup_seal(
                PASSPHRASE,
                &BACKUP_FLOOR,
                None,
                &store,
                &wallets(),
                &world.hardware,
            )
            .unwrap();
        let sealed = world
            .session
            .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &world.hardware)
            .unwrap();
        let mut decoy = unlock(
            SECOND_PASSWORD,
            &world.slot_a,
            &sealed.slot,
            &world.hardware,
        )
        .unwrap();

        let both = decoy
            .backup_seal(
                DURESS_PASSPHRASE,
                &BACKUP_FLOOR,
                Some(&real.file),
                &sealed.store,
                &wallets(),
                &world.hardware,
            )
            .unwrap();

        // Same size, same header, and the real section is exactly as the real slot left it.
        assert_eq!(both.file.len(), BACKUP_FILE_LEN);
        assert_eq!(both.file[..15], real.file[..15]);
        assert_eq!(changed_sections(&real.file, &both.file).len(), 1);
        assert_eq!(
            address_in(&both.file, PASSPHRASE, &world.hardware),
            TEST_JUNK_ADDRESS_0
        );
        assert_ne!(
            address_in(&both.file, DURESS_PASSPHRASE, &world.hardware),
            TEST_JUNK_ADDRESS_0
        );
        // The decoy now holds the key to its section and can update it later.
        let updated = decoy
            .backup_update(&both.file, &sealed.store, &wallets())
            .unwrap();
        assert_eq!(updated.len(), BACKUP_FILE_LEN);
    }
}

#[test]
fn the_real_slot_claims_its_own_section_in_a_file_the_decoy_created() {
    for _ in 0..ROUNDS {
        let mut world = world();
        let store = world.store.clone();
        let sealed = world
            .session
            .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &world.hardware)
            .unwrap();
        let mut decoy = unlock(
            SECOND_PASSWORD,
            &world.slot_a,
            &sealed.slot,
            &world.hardware,
        )
        .unwrap();
        let first = decoy
            .backup_seal(
                DURESS_PASSPHRASE,
                &BACKUP_FLOOR,
                None,
                &sealed.store,
                &wallets(),
                &world.hardware,
            )
            .unwrap();

        let both = world
            .session
            .backup_seal(
                PASSPHRASE,
                &BACKUP_FLOOR,
                Some(&first.file),
                &store,
                &wallets(),
                &world.hardware,
            )
            .unwrap();

        assert_eq!(both.file.len(), BACKUP_FILE_LEN);
        assert_eq!(both.file[..15], first.file[..15]);
        assert_eq!(changed_sections(&first.file, &both.file).len(), 1);
        assert_eq!(
            address_in(&both.file, PASSPHRASE, &world.hardware),
            TEST_JUNK_ADDRESS_0
        );
        assert_ne!(
            address_in(&both.file, DURESS_PASSPHRASE, &world.hardware),
            TEST_JUNK_ADDRESS_0
        );
    }
}

#[test]
fn a_restored_install_keeps_the_two_sections_apart() {
    let mut world = world();
    let store = world.store.clone();
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();

    let hardware = TestHardware::android();
    let backup = open_backup(&written.file, PASSPHRASE).unwrap();
    let restored = restore(&backup, PASSWORD, &DEVICE_FLOOR, None, None, &hardware).unwrap();
    let session = unlock(PASSWORD, &restored.slot_a, &restored.slot_b, &hardware).unwrap();
    let sealed = session
        .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &hardware)
        .unwrap();
    let mut decoy = unlock(SECOND_PASSWORD, &restored.slot_a, &sealed.slot, &hardware).unwrap();
    let both = decoy
        .backup_seal(
            DURESS_PASSPHRASE,
            &BACKUP_FLOOR,
            Some(&written.file),
            &sealed.store,
            &wallets(),
            &hardware,
        )
        .unwrap();
    assert!(open_backup(&both.file, PASSPHRASE).is_ok());
    assert!(open_backup(&both.file, DURESS_PASSPHRASE).is_ok());
}

#[test]
fn a_file_looks_the_same_whoever_wrote_first() {
    let mut sizes = Vec::new();
    for real_first in [true, false] {
        let mut world = world();
        let store = world.store.clone();
        let sealed = world
            .session
            .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &world.hardware)
            .unwrap();
        let mut decoy = unlock(
            SECOND_PASSWORD,
            &world.slot_a,
            &sealed.slot,
            &world.hardware,
        )
        .unwrap();
        let (first, second) = if real_first {
            let real = world
                .session
                .backup_seal(
                    PASSPHRASE,
                    &BACKUP_FLOOR,
                    None,
                    &store,
                    &wallets(),
                    &world.hardware,
                )
                .unwrap();
            let both = decoy
                .backup_seal(
                    DURESS_PASSPHRASE,
                    &BACKUP_FLOOR,
                    Some(&real.file),
                    &sealed.store,
                    &wallets(),
                    &world.hardware,
                )
                .unwrap();
            (real.file, both.file)
        } else {
            let own = decoy
                .backup_seal(
                    DURESS_PASSPHRASE,
                    &BACKUP_FLOOR,
                    None,
                    &sealed.store,
                    &wallets(),
                    &world.hardware,
                )
                .unwrap();
            let both = world
                .session
                .backup_seal(
                    PASSPHRASE,
                    &BACKUP_FLOOR,
                    Some(&own.file),
                    &store,
                    &wallets(),
                    &world.hardware,
                )
                .unwrap();
            (own.file, both.file)
        };
        sizes.push((first.len(), second.len(), first[..6].to_vec()));
    }
    assert_eq!(sizes[0], sizes[1]);
    assert_eq!(sizes[0].0, BACKUP_FILE_LEN);
}

#[test]
fn a_real_update_after_the_decoy_wrote_its_section_keeps_the_real_backup_openable() {
    for _ in 0..ROUNDS {
        let mut world = world();
        let store = world.store.clone();
        let real = world
            .session
            .backup_seal(
                PASSPHRASE,
                &BACKUP_FLOOR,
                None,
                &store,
                &wallets(),
                &world.hardware,
            )
            .unwrap();
        let sealed = world
            .session
            .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &world.hardware)
            .unwrap();
        let mut decoy = unlock(
            SECOND_PASSWORD,
            &world.slot_a,
            &sealed.slot,
            &world.hardware,
        )
        .unwrap();
        let both = decoy
            .backup_seal(
                DURESS_PASSPHRASE,
                &BACKUP_FLOOR,
                Some(&real.file),
                &sealed.store,
                &wallets(),
                &world.hardware,
            )
            .unwrap();

        let updated = world
            .session
            .backup_update(&both.file, &store, &wallets())
            .unwrap();

        assert_eq!(
            address_in(&updated, PASSPHRASE, &world.hardware),
            TEST_JUNK_ADDRESS_0
        );
        assert_ne!(
            address_in(&updated, DURESS_PASSPHRASE, &world.hardware),
            TEST_JUNK_ADDRESS_0
        );
    }
}

#[test]
fn a_real_update_refuses_a_file_whose_section_was_replaced() {
    for _ in 0..ROUNDS {
        let mut world = world();
        let store = world.store.clone();
        world
            .session
            .backup_seal(
                PASSPHRASE,
                &BACKUP_FLOOR,
                None,
                &store,
                &wallets(),
                &world.hardware,
            )
            .unwrap();
        let sealed = world
            .session
            .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &world.hardware)
            .unwrap();
        let mut decoy = unlock(
            SECOND_PASSWORD,
            &world.slot_a,
            &sealed.slot,
            &world.hardware,
        )
        .unwrap();
        // A new file made under coercion replaces the real section with random bytes.
        let replaced = decoy
            .backup_seal(
                DURESS_PASSPHRASE,
                &BACKUP_FLOOR,
                None,
                &sealed.store,
                &wallets(),
                &world.hardware,
            )
            .unwrap();

        assert_eq!(
            world
                .session
                .backup_update(&replaced.file, &store, &wallets())
                .err(),
            Some(KeyError::Corrupted)
        );
    }
}

#[test]
fn a_slot_that_already_wrote_a_section_cannot_start_a_new_file() {
    let mut world = world();
    let store = world.store.clone();
    world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    assert_eq!(
        world
            .session
            .backup_seal(
                PASSPHRASE,
                &BACKUP_FLOOR,
                None,
                &store,
                &wallets(),
                &world.hardware
            )
            .err(),
        Some(KeyError::NotAvailable)
    );
}

#[test]
fn updating_uses_the_stored_salt_not_the_one_in_the_file() {
    let mut world = world();
    let store = world.store.clone();
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    let updated = world
        .session
        .backup_update(&written.file, &store, &wallets())
        .unwrap();
    // The section keeps the salt it was sealed under, so the passphrase still opens it.
    assert_eq!(
        address_in(&updated, PASSPHRASE, &world.hardware),
        TEST_JUNK_ADDRESS_0
    );
}

/// A persona store document byte for byte as the signer module writes it: the app's JSON
/// document (`encodeDocument`) passed through `BookSection.carryOver`, with the native section
/// that `BookSection.write` adds (an empty book in its fixed 65 540-byte frame).
fn native_store_document(contacts: &str) -> Vec<u8> {
    use base64::Engine as _;
    let frame = base64::engine::general_purpose::STANDARD.encode(vec![0u8; 4 + 64 * 1024]);
    format!(
        concat!(
            r#"{{"v":1,"persona":{{"contacts":{contacts},"sent":[],"walletConnect":{{}},"#,
            r#""backup":{{"phrase":{{"state":"none"}},"file":null}}}},"#,
            r#""settings":{{"autoLock":"1m","mode":"testnet"}},"#,
            r#""native":{{"book":"{frame}","filterInserts":"","#,
            r#""guardianWordsChecked":"00000000000000000000"}}}}"#
        ),
        contacts = contacts,
        frame = frame,
    )
    .into_bytes()
}

const CONTACTS: &str =
    r#"[{"name":"Rent","address":"0x1111111111111111111111111111111111111111"}]"#;

#[test]
fn a_store_the_signer_module_wrote_can_be_backed_up() {
    let mut world = world();
    let store = world
        .session
        .store_seal(&native_store_document(CONTACTS))
        .unwrap();
    let written = world.session.backup_seal(
        PASSPHRASE,
        &BACKUP_FLOOR,
        None,
        &store,
        &wallets(),
        &world.hardware,
    );
    assert!(written.is_ok(), "{:?}", written.err());
}

#[test]
fn a_restored_store_is_a_document_the_app_reads_and_keeps_the_address_book() {
    let mut world = world();
    let store = world
        .session
        .store_seal(&native_store_document(CONTACTS))
        .unwrap();
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();

    let hardware = TestHardware::android();
    let backup = open_backup(&written.file, PASSPHRASE).unwrap();
    let restored = restore(&backup, PASSWORD, &DEVICE_FLOOR, None, None, &hardware).unwrap();
    let session = unlock(PASSWORD, &restored.slot_a, &restored.slot_b, &hardware).unwrap();
    let document: serde_json::Value =
        serde_json::from_slice(&session.store_open(&restored.store_a).unwrap()).unwrap();
    // The app refuses any document without its version tag; the native section is rebuilt at
    // first open, and nothing else of the old phone's document is carried over.
    assert_eq!(
        document,
        serde_json::json!({
            "v": 1,
            "persona": { "contacts": serde_json::from_str::<serde_json::Value>(CONTACTS).unwrap() },
        })
    );
}

#[test]
fn a_store_with_an_empty_address_book_restores_to_the_empty_store() {
    let mut world = world();
    let store = world
        .session
        .store_seal(&native_store_document("[]"))
        .unwrap();
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    let hardware = TestHardware::android();
    let backup = open_backup(&written.file, PASSPHRASE).unwrap();
    let restored = restore(&backup, PASSWORD, &DEVICE_FLOOR, None, None, &hardware).unwrap();
    let session = unlock(PASSWORD, &restored.slot_a, &restored.slot_b, &hardware).unwrap();
    assert_eq!(
        session.store_open(&restored.store_a).unwrap().as_slice(),
        b"\xa0"
    );
}

/// A valid wallet list: Main at account 0 of the test words.
fn wallets() -> Vec<u8> {
    let mut out = vec![0u8; LIST_LEN];
    out[..5].copy_from_slice(b"VGWL\x01");
    out[6] = 1;
    out[8..12].copy_from_slice(&1u32.to_be_bytes());
    out[12] = 1;
    out[16] = 1;
    let address: alloy_primitives::Address = TEST_JUNK_ADDRESS_0.parse().unwrap();
    out[22..42].copy_from_slice(address.as_slice());
    out[42] = 4;
    out[43..47].copy_from_slice(b"Main");
    out
}

#[test]
fn the_wallet_list_travels_in_the_backup() {
    let mut world = world();
    let store = store_with_lists(&world);
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    assert_eq!(written.file.len(), BACKUP_FILE_LEN);
    let opened = open_backup(&written.file, PASSPHRASE).unwrap();
    assert_eq!(opened.wallet_list(), Some(wallets()));
    // Renaming changes the list; an update carries the new one.
    let mut renamed = wallets();
    renamed[43..47].copy_from_slice(b"Home");
    let reopened = unlock(PASSWORD, &written.slot_blob, &world.slot_b, &world.hardware).unwrap();
    let updated = reopened
        .backup_update(&written.file, &store, &renamed)
        .unwrap();
    assert_eq!(updated.len(), BACKUP_FILE_LEN);
    assert_eq!(
        open_backup(&updated, PASSPHRASE).unwrap().wallet_list(),
        Some(renamed)
    );
}

#[test]
fn a_wallet_list_that_does_not_decode_is_refused_before_anything_is_written() {
    let mut world = world();
    let store = store_with_lists(&world);
    let mut broken = wallets();
    broken[7] = 0x80;
    world.hardware.reset();
    for list in [broken.as_slice(), &[], &wallets()[..LIST_LEN - 1]] {
        assert_eq!(
            world
                .session
                .backup_seal(
                    PASSPHRASE,
                    &BACKUP_FLOOR,
                    None,
                    &store,
                    list,
                    &world.hardware
                )
                .err(),
            Some(KeyError::Corrupted)
        );
    }
    // No password attempt was counted for the refusals.
    assert!(world.hardware.calls().is_empty());
    let written = world
        .session
        .backup_seal(
            PASSPHRASE,
            &BACKUP_FLOOR,
            None,
            &store,
            &wallets(),
            &world.hardware,
        )
        .unwrap();
    assert_eq!(
        world
            .session
            .backup_update(&written.file, &store, &broken)
            .err(),
        Some(KeyError::Corrupted)
    );
}

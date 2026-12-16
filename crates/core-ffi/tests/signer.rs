#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! The native signer surface as Kotlin and Swift will call it, with a Rust stand-in for the
//! hardware.

mod wallets_support;

use std::sync::Arc;
use wallets_support::{account, wallets};

use hmac::{Hmac, KeyInit, Mac};
use sha2::{Digest, Sha256};
use vigil_core::signing::{ConfirmGate, SignFailure};
use vigil_core_ffi::{
    BackupError, Clock, Confirmation, GatedSignError, GuardianKey, HardwareBinding, HardwareError,
    HardwareKind, KdfParams, KeyError, Seed, SlotId, UnlockError, WalletError, WordAnswer,
    WordCount, attempt_begin, attempt_biometric_result, attempt_failures,
    attempt_password_unlocked, attempt_state_new, attempt_wait_secs, bip39_words, book_empty,
    normalise_password, open_backup, passphrase_strength, password_required, password_rules,
    provision, restore, unlock, unlock_with_keys, wallet_list_view,
};

const PASSWORD: &[u8] = b"plum orbit cascade 48";
const FLOOR: KdfParams = KdfParams {
    memory_kib: 65_536,
    iterations: 3,
    parallelism: 1,
};
const BACKUP_FLOOR: KdfParams = KdfParams {
    memory_kib: 131_072,
    iterations: 4,
    parallelism: 1,
};

struct Android {
    panics: bool,
}

impl HardwareBinding for Android {
    fn kind(&self) -> HardwareKind {
        HardwareKind::Hmac
    }

    fn derive(&self, slot: SlotId, input: Vec<u8>) -> Result<Vec<u8>, HardwareError> {
        if self.panics {
            panic!("native side blew up");
        }
        let letter = match slot {
            SlotId::A => b'A',
            SlotId::B => b'B',
        };
        let mut mac = Hmac::<Sha256>::new_from_slice(&[letter; 32]).unwrap();
        mac.update(&input);
        Ok(mac.finalize().into_bytes().to_vec())
    }
}

fn hardware() -> Arc<dyn HardwareBinding> {
    Arc::new(Android { panics: false })
}

fn seed() -> Arc<Seed> {
    // Fixed entropy, so a failure reproduces.
    Seed::from_entropy(vec![0x7f; 16]).unwrap()
}

fn unlocked(seed: &Arc<Seed>) -> Arc<vigil_core_ffi::Session> {
    let provisioned = provision(
        seed.clone(),
        PASSWORD.to_vec(),
        FLOOR,
        None,
        None,
        hardware(),
    )
    .unwrap();
    unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a,
        provisioned.slot_b,
        hardware(),
    )
    .unwrap()
}

struct Gate;

impl ConfirmGate for Gate {
    type Denied = ();

    fn confirm_digest(
        &self,
        request: &vigil_core::policy::SignRequest,
        signer: alloy_primitives::Address,
    ) -> Result<[u8; 32], ()> {
        let mut hasher = Sha256::new();
        hasher.update(vigil_core::policy::signing_digest(request));
        hasher.update(signer.as_slice());
        Ok(hasher.finalize().into())
    }
}

#[test]
fn words_are_the_bip39_list_and_seeds_round_trip_through_indices() {
    let words = bip39_words();
    assert_eq!(
        (words.len(), words[0].as_str(), words[2047].as_str()),
        (2048, "abandon", "zoo")
    );
    for count in [WordCount::Twelve, WordCount::TwentyFour] {
        let seed = Seed::generate(count).unwrap();
        let indices = seed.word_indices();
        assert_eq!(
            indices.len(),
            if count == WordCount::Twelve { 24 } else { 48 }
        );
        assert_eq!(
            Seed::from_word_indices(indices.clone())
                .unwrap()
                .word_indices(),
            indices
        );
    }
    assert_eq!(
        Seed::from_entropy(vec![0; 17]).err(),
        Some(KeyError::InvalidEntropy)
    );
    assert_eq!(
        Seed::from_word_indices(vec![0; 10]).err(),
        Some(KeyError::InvalidWordCount)
    );
    let mut bad_checksum = vec![0u8; 24];
    bad_checksum[23] = 4;
    assert_eq!(
        Seed::from_word_indices(bad_checksum).err(),
        Some(KeyError::InvalidChecksum)
    );
    let mut out_of_list = vec![0u8; 24];
    out_of_list[0] = 0x08;
    assert_eq!(
        Seed::from_word_indices(out_of_list).err(),
        Some(KeyError::InvalidEntropy)
    );
}

#[test]
fn provision_unlock_and_lock() {
    let provisioned = provision(seed(), PASSWORD.to_vec(), FLOOR, None, None, hardware()).unwrap();
    assert_eq!(provisioned.slot_a.len(), 582);
    assert_eq!(provisioned.install_salt.len(), 32);
    let session = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a.clone(),
        provisioned.slot_b.clone(),
        hardware(),
    )
    .unwrap();
    assert_eq!(session.slot().unwrap(), SlotId::A);
    let address = account(&session, 0).unwrap();
    assert!(address.starts_with("0x") && address.len() == 42);

    session.lock();
    assert_eq!(account(&session, 0).err(), Some(WalletError::Locked));
    assert_eq!(session.store_seal(vec![0xa0]).err(), Some(KeyError::Locked));
    session.lock();

    assert_eq!(
        unlock(
            b"000000".to_vec(),
            provisioned.slot_a.clone(),
            provisioned.slot_b.clone(),
            hardware()
        )
        .err(),
        Some(UnlockError::WrongPin)
    );
    let key_a = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a.clone(),
        provisioned.slot_b.clone(),
        hardware(),
    )
    .unwrap()
    .biometric_key()
    .unwrap();
    let by_key =
        unlock_with_keys(key_a, vec![9; 32], provisioned.slot_a, provisioned.slot_b).unwrap();
    assert_eq!(account(&by_key, 0).unwrap(), address);
}

#[test]
fn core_failures_that_the_app_cannot_act_on_become_internal() {
    let too_weak = KdfParams {
        memory_kib: 8,
        ..FLOOR
    };
    assert_eq!(
        provision(seed(), PASSWORD.to_vec(), too_weak, None, None, hardware()).err(),
        Some(KeyError::Internal)
    );
    assert_eq!(
        provision(seed(), b"12".to_vec(), FLOOR, None, None, hardware()).err(),
        Some(KeyError::WeakPassword)
    );
}

#[test]
fn a_panic_in_native_code_fails_closed_instead_of_unwinding() {
    let angry: Arc<dyn HardwareBinding> = Arc::new(Android { panics: true });
    assert_eq!(
        provision(seed(), PASSWORD.to_vec(), FLOOR, None, None, angry.clone()).err(),
        Some(KeyError::Internal)
    );
    let provisioned = provision(seed(), PASSWORD.to_vec(), FLOOR, None, None, hardware()).unwrap();
    assert_eq!(
        unlock(
            PASSWORD.to_vec(),
            provisioned.slot_a.clone(),
            provisioned.slot_b.clone(),
            angry.clone()
        )
        .err(),
        Some(UnlockError::Internal)
    );
    let session = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a,
        provisioned.slot_b,
        hardware(),
    )
    .unwrap();
    assert_eq!(
        session.reveal_seed(PASSWORD.to_vec(), angry).err(),
        Some(KeyError::Internal)
    );
    // The session survives the failed call.
    assert!(account(&session, 0).is_ok());
}

#[test]
fn imports_and_the_decoy_work_through_the_object() {
    let provisioned = provision(seed(), PASSWORD.to_vec(), FLOOR, None, None, hardware()).unwrap();
    let session = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a.clone(),
        provisioned.slot_b.clone(),
        hardware(),
    )
    .unwrap();
    let list = wallets(&session);
    let imported = session
        .wallet_import(list.clone(), vec![0x11; 32], "Spare".into())
        .unwrap();
    assert!(imported.entry.can_sign);
    assert!(!imported.slot_blob.is_empty());
    assert_eq!(
        session
            .wallet_import(imported.list.clone(), vec![0x11; 32], "Again".into())
            .err(),
        Some(WalletError::KeyHeld)
    );
    let removed = session
        .wallet_remove(
            imported.list,
            book_empty(),
            imported.entry.id,
            Some(PASSWORD.to_vec()),
            hardware(),
        )
        .unwrap();
    assert!(removed.slot_blob.is_some());
    assert_eq!(
        wallet_list_view(removed.reconciled.list)
            .unwrap()
            .entries
            .len(),
        1
    );

    let second = b"quiet harbour lantern 7";
    let sealed = session
        .seal_other(Some(PASSWORD.to_vec()), second.to_vec(), None, hardware())
        .unwrap();
    let decoy = unlock(
        second.to_vec(),
        provisioned.slot_a.clone(),
        sealed.slot.clone(),
        hardware(),
    )
    .unwrap();
    assert_eq!(decoy.slot().unwrap(), SlotId::B);
    assert!(!decoy.must_set_password().unwrap());
    assert_eq!(
        decoy
            .seal_other(Some(second.to_vec()), second.to_vec(), None, hardware())
            .err(),
        Some(KeyError::PasswordsEqual)
    );
    assert_eq!(
        decoy
            .clear_other(b"not the password".to_vec(), hardware())
            .err(),
        Some(KeyError::WrongPin)
    );
    let cleared = decoy.clear_other(second.to_vec(), hardware()).unwrap();
    assert_eq!(
        unlock(PASSWORD.to_vec(), cleared.slot, sealed.slot, hardware()).err(),
        Some(UnlockError::WrongPin)
    );
}

#[test]
fn the_password_field_bytes_are_nfc_and_the_rules_are_reported_one_by_one() {
    assert_eq!(
        normalise_password("cafe\u{301}".to_owned()),
        "caf\u{e9}".as_bytes()
    );
    let rules = password_rules(b"qwertyuiop".to_vec()).unwrap();
    assert!(rules.length && !rules.not_common && rules.not_repeated);
    assert_eq!(
        password_rules(Vec::new()).err(),
        Some(KeyError::InvalidPassword)
    );
}

#[test]
fn the_signing_seam_signs_the_confirmed_sheet_and_nothing_else() {
    let provisioned = provision(seed(), PASSWORD.to_vec(), FLOOR, None, None, hardware()).unwrap();
    let session = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a,
        provisioned.slot_b,
        hardware(),
    )
    .unwrap();
    let signer: alloy_primitives::Address = account(&session, 0).unwrap().parse().unwrap();
    let same_request = vigil_core::policy::SignRequest::PersonalMessage {
        signer: vigil_core::policy::Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"hello".to_vec(),
    };
    let confirmed = Gate.confirm_digest(&same_request, signer).unwrap();
    let password = || Confirmation::Password {
        password: PASSWORD.to_vec(),
    };

    let signature = session
        .sign_confirmed(&same_request, &Gate, &confirmed, password(), hardware())
        .unwrap();
    assert_eq!(signature.len(), 65);
    assert_eq!(
        session.sign_confirmed(&same_request, &Gate, &[0; 32], password(), hardware()),
        Err(GatedSignError::Failed(SignFailure::ConfirmationInvalid))
    );
    assert_eq!(
        session.sign_confirmed(
            &same_request,
            &Gate,
            &confirmed,
            Confirmation::Password {
                password: b"000000".to_vec()
            },
            hardware()
        ),
        Err(GatedSignError::Failed(SignFailure::ConfirmationInvalid))
    );
    session.lock();
    assert_eq!(
        session.sign_confirmed(&same_request, &Gate, &confirmed, password(), hardware()),
        Err(GatedSignError::Locked)
    );
}

#[test]
fn backups_round_trip_through_the_object_surface() {
    let passphrase = b"k9#Lm2$vQx7!pR4z".to_vec();
    assert!(passphrase_strength(passphrase.clone()).acceptable);
    assert!(!passphrase_strength(b"short".to_vec()).acceptable);

    let provisioned = provision(seed(), PASSWORD.to_vec(), FLOOR, None, None, hardware()).unwrap();
    let session = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a.clone(),
        provisioned.slot_b.clone(),
        hardware(),
    )
    .unwrap();
    assert_eq!(
        session
            .backup_update(
                vec![0; 65_663],
                provisioned.store_a.clone(),
                backup_wallets()
            )
            .err(),
        Some(KeyError::NotAvailable)
    );
    let written = session
        .backup_seal(
            passphrase.clone(),
            BACKUP_FLOOR,
            None,
            provisioned.store_a.clone(),
            backup_wallets(),
            hardware(),
        )
        .unwrap();
    assert_eq!(written.file.len(), 65_663);
    assert_eq!(
        open_backup(written.file.clone(), b"wrong passphrase".to_vec()).err(),
        Some(BackupError::Unreadable)
    );

    let opened = open_backup(written.file, passphrase).unwrap();
    assert_eq!(opened.wallet_list(), Some(backup_wallets()));
    let restored = restore(opened, PASSWORD.to_vec(), FLOOR, None, None, hardware()).unwrap();
    let again = unlock(
        PASSWORD.to_vec(),
        restored.slot_a,
        restored.slot_b,
        hardware(),
    )
    .unwrap();
    assert_eq!(account(&again, 0).unwrap(), account(&session, 0).unwrap());
}

#[test]
fn guardian_words_are_shown_checked_and_restored_across_the_boundary() {
    let session = unlocked(&seed());
    assert!(!session.reserves_account_zero().unwrap());
    assert_eq!(session.migrated_slot().unwrap(), None);
    assert_eq!(
        session
            .reveal_guardian_words(b"not the password".to_vec(), hardware())
            .err(),
        Some(KeyError::WrongPin)
    );

    let words = String::from_utf8(
        session
            .reveal_guardian_words(PASSWORD.to_vec(), hardware())
            .unwrap(),
    )
    .unwrap();
    let list = bip39_words();
    let indices: Vec<u16> = words
        .split(' ')
        .map(|word| u16::try_from(list.iter().position(|known| known == word).unwrap()).unwrap())
        .collect();
    assert_eq!(indices.len(), 12);
    let answer = |position: u8, word: u16| WordAnswer { position, word };
    let right: Vec<WordAnswer> = [2, 7, 11]
        .into_iter()
        .map(|position| answer(position, indices[usize::from(position)]))
        .collect();
    assert!(session.check_guardian_words(right.clone()).unwrap());
    let mut wrong = right.clone();
    wrong[1].word = (wrong[1].word + 1) % 2048;
    assert!(!session.check_guardian_words(wrong).unwrap());
    let mut repeated = right;
    repeated[2].position = 2;
    assert_eq!(
        session.check_guardian_words(repeated).err(),
        Some(KeyError::IndexOutOfRange)
    );

    let before = session
        .guardian_address(GuardianKey::Tree { index: 0 })
        .unwrap();
    assert_eq!(
        session.guardian_address(GuardianKey::Legacy).err(),
        Some(KeyError::NotAvailable)
    );
    let other = Seed::from_entropy(vec![9; 16]).unwrap();
    assert_eq!(
        session
            .restore_guardian_entropy(other.clone(), vec![0xff])
            .err(),
        Some(KeyError::NotAvailable)
    );
    session
        .restore_guardian_entropy(other, book_empty())
        .unwrap();
    assert_ne!(
        session
            .guardian_address(GuardianKey::Tree { index: 0 })
            .unwrap(),
        before
    );
    session.lock();
    assert_eq!(
        session.check_guardian_words(vec![]).err(),
        Some(KeyError::Locked)
    );
}

#[test]
fn the_attempt_counter_round_trips_through_stored_bytes_and_fails_closed() {
    let clock = |uptime_secs| Clock {
        wall_secs: 1_800_000_000 + uptime_secs,
        boot_id: 3,
        uptime_secs,
    };
    let mut state = attempt_state_new();
    assert!(password_required(state.clone(), clock(0)));
    for _ in 0..10 {
        let check = attempt_begin(state, clock(10));
        assert_eq!(check.wait_secs, 0);
        state = check.state;
    }
    assert_eq!(attempt_wait_secs(state.clone(), clock(10)), 30);
    assert_eq!(attempt_begin(state.clone(), clock(20)).wait_secs, 20);
    state = attempt_password_unlocked(state, clock(40));
    assert_eq!(attempt_wait_secs(state.clone(), clock(40)), 0);
    assert!(!password_required(state.clone(), clock(41)));
    for _ in 0..5 {
        state = attempt_biometric_result(state, false);
    }
    assert!(password_required(state, clock(42)));

    assert_eq!(attempt_begin(vec![], clock(50)).wait_secs, 3_600);
}

#[test]
fn the_failure_count_is_read_by_the_core_and_damaged_state_reads_as_the_most() {
    let clock = Clock {
        wall_secs: 1_800_000_000,
        boot_id: 7,
        uptime_secs: 100,
    };
    let state = attempt_state_new();
    assert_eq!(attempt_failures(state.clone()), 0);
    let once = attempt_begin(state, clock).state;
    assert_eq!(attempt_failures(once.clone()), 1);
    let twice = attempt_begin(once.clone(), clock).state;
    assert_eq!(attempt_failures(twice), 2);
    assert_eq!(attempt_failures(attempt_password_unlocked(once, clock)), 0);
    for damaged in [Vec::new(), vec![0xff; 47], vec![0; 46]] {
        assert_eq!(attempt_failures(damaged), u32::MAX);
    }
}

/// A valid wallet list: Main at account 0.
fn backup_wallets() -> Vec<u8> {
    let mut out = vec![0u8; 1040];
    out[..5].copy_from_slice(b"VGWL\x01");
    out[6] = 1;
    out[8..12].copy_from_slice(&1u32.to_be_bytes());
    out[12] = 1;
    out[16] = 1;
    out[22..42].copy_from_slice(&[0x11; 20]);
    out[42] = 4;
    out[43..47].copy_from_slice(b"Main");
    out
}

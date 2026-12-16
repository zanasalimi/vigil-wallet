#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! Two phones pairing through the native surface, with their frames sent as text.

mod wallets_support;

use std::sync::Arc;
use wallets_support::{MAIN, account, wallets};

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use vigil_core_ffi::{
    BookError, Frame, GuardianKey, HardwareBinding, HardwareError, HardwareKind, KdfParams,
    KeyError, PairError, PairParams, PairRole, PairedRecord, Pairing, Seed, Session, SlotId,
    VaultKey, book_empty, book_view, frame_decode, frame_encode, pair_vault_code, provision,
    unlock,
};

const PASSWORD: &[u8] = b"plum orbit cascade 48";
const NOW: u64 = 1_800_000_000;
const SECOND_PASSWORD: &[u8] = b"quiet harbour lantern 7";
const FLOOR: KdfParams = KdfParams {
    memory_kib: 65_536,
    iterations: 3,
    parallelism: 1,
};
const PARAMS: PairParams = PairParams {
    chain_id: 84_532,
    cooldown_secs: 172_800,
    expiration_secs: 604_800,
};

struct Android;

impl HardwareBinding for Android {
    fn kind(&self) -> HardwareKind {
        HardwareKind::Hmac
    }

    fn derive(&self, slot: SlotId, input: Vec<u8>) -> Result<Vec<u8>, HardwareError> {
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
    Arc::new(Android)
}

fn phone(entropy: u8) -> Arc<Session> {
    let provisioned = provision(
        Seed::from_entropy(vec![entropy; 16]).unwrap(),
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

fn second_persona() -> Arc<Session> {
    let provisioned = provision(
        Seed::from_entropy(vec![2; 16]).unwrap(),
        PASSWORD.to_vec(),
        FLOOR,
        None,
        None,
        hardware(),
    )
    .unwrap();
    let real = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a.clone(),
        provisioned.slot_b,
        hardware(),
    )
    .unwrap();
    let sealed = real
        .seal_other(
            Some(PASSWORD.to_vec()),
            SECOND_PASSWORD.to_vec(),
            None,
            hardware(),
        )
        .unwrap();
    unlock(
        SECOND_PASSWORD.to_vec(),
        provisioned.slot_a,
        sealed.slot,
        hardware(),
    )
    .unwrap()
}

fn begin_guardian(session: &Arc<Session>) -> Result<Arc<Pairing>, PairError> {
    Pairing::begin_guardian(
        session.clone(),
        "Guardian".into(),
        book_empty(),
        vec![false; 64],
    )
}

fn confirmed(pairing: &Pairing, session: &Arc<Session>) -> PairedRecord {
    let done = pairing
        .confirm(true, session.clone(), book_empty())
        .unwrap()
        .unwrap();
    let view = book_view(done.book).unwrap();
    assert_eq!(view.pairings.len(), 1);
    done.record
}

/// What goes over the air: encoded to text and decoded again.
fn across(frame: Frame) -> Frame {
    frame_decode(frame_encode(frame).unwrap(), NOW).unwrap()
}

#[test]
fn two_phones_pair_through_text_frames_and_agree_on_the_code() {
    let (main_phone, guardian_phone) = (phone(1), phone(2));
    let main = Pairing::begin_main(
        main_phone.clone(),
        wallets(&main_phone),
        MAIN,
        "Main phone".into(),
        "Ana".into(),
        PARAMS,
    )
    .unwrap();
    let guardian = begin_guardian(&guardian_phone).unwrap();
    assert_eq!(main.role(), PairRole::Main);
    assert_eq!(guardian.role(), PairRole::Guardian);

    guardian
        .accept(across(main.frame(main_phone.clone()).unwrap()))
        .unwrap();
    main.accept(across(guardian.frame(guardian_phone.clone()).unwrap()))
        .unwrap();
    guardian
        .accept(across(main.frame(main_phone.clone()).unwrap()))
        .unwrap();

    let code = main.code().unwrap();
    assert_eq!(code.len(), 6);
    assert_eq!(code, guardian.code().unwrap());

    let main_record = confirmed(&main, &main_phone);
    let guardian_record = confirmed(&guardian, &guardian_phone);
    assert_eq!(main_record.own, account(&main_phone, 0).unwrap());
    assert_eq!(
        main_record.peer,
        guardian_phone
            .guardian_address(GuardianKey::Tree { index: 0 })
            .unwrap()
    );
    assert_eq!(guardian_record.own, main_record.peer);
    assert_eq!(guardian_record.peer, main_record.own);
    assert_eq!(main_record.peer_label, "Guardian");
    assert_eq!(guardian_record.peer_label, "Main phone");
    assert_eq!(main_record.owner_name, "Ana");
    assert_eq!(guardian_record.owner_name, "Ana");
    assert_eq!(main_record.params, PARAMS);
    assert_eq!(guardian_record.params, PARAMS);
    assert_eq!(main_record.peer_pubkey.len(), 33);
}

#[test]
fn every_persona_can_take_either_part() {
    // A second persona that refused to pair would tell an observer which password was typed.
    for session in [phone(1), second_persona()] {
        assert!(begin_guardian(&session).is_ok());
        assert!(
            Pairing::begin_main(
                session.clone(),
                wallets(&session),
                MAIN,
                "Phone".into(),
                "Ana".into(),
                PARAMS
            )
            .is_ok()
        );
    }
}

#[test]
fn an_owner_name_that_is_not_plain_text_is_refused_before_anything_is_shown() {
    let wallet = phone(1);
    let list = wallets(&wallet);
    assert_eq!(
        Pairing::begin_main(
            wallet,
            list,
            MAIN,
            "Phone".into(),
            "Ana\u{202e}".into(),
            PARAMS
        )
        .err(),
        Some(PairError::BadName)
    );
}

#[test]
fn a_locked_session_cannot_pair() {
    let wallet = phone(1);
    let list = wallets(&wallet);
    wallet.lock();
    assert_eq!(
        Pairing::begin_main(wallet, list, MAIN, "Phone".into(), "Ana".into(), PARAMS).err(),
        Some(PairError::Locked)
    );
}

#[test]
fn bad_input_is_refused_with_a_typed_error() {
    let wallet = phone(1);
    assert_eq!(
        Pairing::begin_main(
            wallet.clone(),
            wallets(&wallet),
            MAIN,
            String::new(),
            "Ana".into(),
            PARAMS
        )
        .err(),
        Some(PairError::BadLabel)
    );
    let one_day = PairParams {
        cooldown_secs: 3_600,
        ..PARAMS
    };
    assert_eq!(
        Pairing::begin_main(
            wallet.clone(),
            wallets(&wallet),
            MAIN,
            "Phone".into(),
            "Ana".into(),
            one_day
        )
        .err(),
        Some(PairError::BadParams)
    );
    assert_eq!(
        Pairing::begin_main(
            wallet.clone(),
            wallets(&wallet),
            99,
            "Phone".into(),
            "Ana".into(),
            PARAMS
        )
        .err(),
        Some(PairError::NotAvailable)
    );
}

#[test]
fn frames_out_of_order_end_the_session() {
    let (main_phone, guardian_phone) = (phone(1), phone(2));
    let main = Pairing::begin_main(
        main_phone.clone(),
        wallets(&main_phone),
        MAIN,
        "Main".into(),
        "Ana".into(),
        PARAMS,
    )
    .unwrap();
    let guardian = begin_guardian(&guardian_phone).unwrap();
    assert_eq!(
        guardian.frame(guardian_phone).err(),
        Some(PairError::WrongOrder)
    );
    let commit = main.frame(main_phone).unwrap();
    assert_eq!(
        guardian.accept(commit).err(),
        Some(PairError::Failed),
        "the guardian was already discarded"
    );
}

#[test]
fn saying_the_codes_differ_gives_no_record() {
    let (main_phone, guardian_phone) = (phone(1), phone(2));
    let main = Pairing::begin_main(
        main_phone.clone(),
        wallets(&main_phone),
        MAIN,
        "Main".into(),
        "Ana".into(),
        PARAMS,
    )
    .unwrap();
    let guardian = begin_guardian(&guardian_phone).unwrap();
    guardian
        .accept(main.frame(main_phone.clone()).unwrap())
        .unwrap();
    main.accept(guardian.frame(guardian_phone).unwrap())
        .unwrap();
    assert_eq!(main.confirm(false, main_phone, book_empty()).unwrap(), None);
    assert_eq!(main.code().err(), Some(PairError::Failed));
}

#[test]
fn the_guardian_part_pairs_with_a_guardian_key_and_never_a_wallet_account() {
    let (main_phone, guardian_phone) = (phone(1), phone(2));
    let main = Pairing::begin_main(
        main_phone.clone(),
        wallets(&main_phone),
        MAIN,
        "Main phone".into(),
        "Ana".into(),
        PARAMS,
    )
    .unwrap();
    let guardian = begin_guardian(&guardian_phone).unwrap();
    guardian
        .accept(across(main.frame(main_phone.clone()).unwrap()))
        .unwrap();
    main.accept(across(guardian.frame(guardian_phone.clone()).unwrap()))
        .unwrap();
    guardian
        .accept(across(main.frame(main_phone).unwrap()))
        .unwrap();
    let record = confirmed(&guardian, &guardian_phone);
    assert_eq!(
        record.own,
        guardian_phone
            .guardian_address(GuardianKey::Tree { index: 0 })
            .unwrap()
    );
    for index in 0..4 {
        assert_ne!(record.own, account(&guardian_phone, index).unwrap());
    }
}

/// Runs the exchange up to the code between `main` on `main_phone` and `guardian`.
fn exchanged(
    main_phone: &Arc<Session>,
    guardian_phone: &Arc<Session>,
    guardian: &Pairing,
) -> Arc<Pairing> {
    let main = Pairing::begin_main(
        main_phone.clone(),
        wallets(main_phone),
        MAIN,
        "Main".into(),
        "Ana".into(),
        PARAMS,
    )
    .unwrap();
    guardian
        .accept(across(main.frame(main_phone.clone()).unwrap()))
        .unwrap();
    main.accept(across(guardian.frame(guardian_phone.clone()).unwrap()))
        .unwrap();
    guardian
        .accept(across(main.frame(main_phone.clone()).unwrap()))
        .unwrap();
    main
}

#[test]
fn a_phone_refuses_a_guardian_key_of_its_own_words() {
    // The second persona of the same install: its guardian keys derive one-way from this
    // persona's, so one person would hold both signatures.
    let provisioned = provision(
        Seed::from_entropy(vec![2; 16]).unwrap(),
        PASSWORD.to_vec(),
        FLOOR,
        None,
        None,
        hardware(),
    )
    .unwrap();
    let main_phone = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a.clone(),
        provisioned.slot_b,
        hardware(),
    )
    .unwrap();
    let sealed = main_phone
        .seal_other(
            Some(PASSWORD.to_vec()),
            SECOND_PASSWORD.to_vec(),
            None,
            hardware(),
        )
        .unwrap();
    let guardian_phone = unlock(
        SECOND_PASSWORD.to_vec(),
        provisioned.slot_a,
        sealed.slot,
        hardware(),
    )
    .unwrap();
    let guardian = begin_guardian(&guardian_phone).unwrap();
    let main = exchanged(&main_phone, &guardian_phone, &guardian);
    assert_eq!(
        main.confirm(true, main_phone, book_empty()).err(),
        Some(PairError::Book {
            error: BookError::SelfGuarding
        })
    );
}

#[test]
fn the_guardian_takes_the_lowest_key_the_book_and_the_chain_leave_free() {
    let (main_phone, guardian_phone) = (phone(1), phone(2));
    let mut used = vec![false; 64];
    used[0] = true;
    used[1] = true;
    let guardian = Pairing::begin_guardian(
        guardian_phone.clone(),
        "Guardian".into(),
        book_empty(),
        used,
    )
    .unwrap();
    exchanged(&main_phone, &guardian_phone, &guardian);
    assert_eq!(
        confirmed(&guardian, &guardian_phone).own,
        guardian_phone
            .guardian_address(GuardianKey::Tree { index: 2 })
            .unwrap()
    );
    assert_eq!(
        Pairing::begin_guardian(
            guardian_phone,
            "Guardian".into(),
            book_empty(),
            vec![true; 64]
        )
        .err(),
        Some(PairError::Book {
            error: BookError::KeysExhausted
        })
    );
}

#[test]
fn account_zero_is_reserved_only_for_the_legacy_guardian_it_is() {
    let session = phone(1);
    let tree = session
        .guardian_address(GuardianKey::Tree { index: 0 })
        .unwrap();
    for other in [account(&session, 1).unwrap(), tree, "0x1".to_owned()] {
        assert_eq!(
            session.reserve_account_zero(other).err(),
            Some(KeyError::NotAvailable)
        );
    }
    assert!(!session.reserves_account_zero().unwrap());
    let account_zero = account(&session, 0).unwrap();
    let resealed = session.reserve_account_zero(account_zero.clone()).unwrap();
    assert!(resealed.is_some_and(|slot| !slot.is_empty()));
    assert!(session.reserves_account_zero().unwrap());
    assert_eq!(session.reserve_account_zero(account_zero).unwrap(), None);
    session.lock();
    assert_eq!(
        session.reserve_account_zero(String::new()).err(),
        Some(KeyError::Locked)
    );
}

#[test]
fn a_vault_code_comes_only_from_a_vault_this_phone_guards() {
    let vault = VaultKey {
        chain_id: PARAMS.chain_id,
        safe: "0x0000000000000000000000000000000000001000".into(),
    };
    let session = phone(2);
    assert_eq!(
        pair_vault_code(session.clone(), book_empty(), vault.clone()).err(),
        Some(PairError::NotAvailable)
    );
    assert_eq!(
        pair_vault_code(session.clone(), vec![0xff], vault).err(),
        Some(PairError::NotAvailable)
    );
    let bad = VaultKey {
        chain_id: PARAMS.chain_id,
        safe: "0x1000".into(),
    };
    assert_eq!(
        pair_vault_code(session, book_empty(), bad).err(),
        Some(PairError::BadParams)
    );
}

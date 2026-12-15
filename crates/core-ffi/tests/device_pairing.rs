#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! Two phones pairing through the native surface, with their frames sent as text.

use std::sync::Arc;

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use vigil_core_ffi::{
    Confirmation, Frame, HardwareBinding, HardwareError, HardwareKind, KdfParams, PairError,
    PairParams, PairRole, Pairing, ReasonCode, Requester, Seed, Session, SignContext, SignError,
    SignRequest, Signer, SlotId, SlotMode, frame_decode, frame_encode, provision, unlock,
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

fn phone(mode: SlotMode, entropy: u8) -> Arc<Session> {
    let provisioned = provision(
        Seed::from_entropy(vec![entropy; 16]).unwrap(),
        mode,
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

fn decoy_of_a_guardian() -> Arc<Session> {
    let provisioned = provision(
        Seed::from_entropy(vec![2; 16]).unwrap(),
        SlotMode::Guardian,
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

/// What goes over the air: encoded to text and decoded again.
fn across(frame: Frame) -> Frame {
    frame_decode(frame_encode(frame).unwrap(), NOW).unwrap()
}

#[test]
fn two_phones_pair_through_text_frames_and_agree_on_the_code() {
    let (main_phone, guardian_phone) = (phone(SlotMode::Wallet, 1), phone(SlotMode::Guardian, 2));
    let main = Pairing::begin_main(
        main_phone.clone(),
        0,
        "Main phone".into(),
        "Ana".into(),
        PARAMS,
    )
    .unwrap();
    let guardian = Pairing::begin_guardian(guardian_phone.clone(), "Guardian".into()).unwrap();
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

    let main_record = main.confirm(true).unwrap().unwrap();
    let guardian_record = guardian.confirm(true).unwrap().unwrap();
    assert_eq!(main_record.own, main_phone.address(0).unwrap());
    assert_eq!(main_record.peer, guardian_phone.address(0).unwrap());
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
fn an_owner_name_that_is_not_plain_text_is_refused_before_anything_is_shown() {
    let wallet = phone(SlotMode::Wallet, 1);
    assert_eq!(
        Pairing::begin_main(wallet, 0, "Phone".into(), "Ana\u{202e}".into(), PARAMS).err(),
        Some(PairError::BadName)
    );
}

#[test]
fn the_wrong_install_cannot_take_a_part() {
    let wallet = phone(SlotMode::Wallet, 1);
    let guardian = phone(SlotMode::Guardian, 2);
    assert_eq!(
        Pairing::begin_guardian(wallet.clone(), "Phone".into()).err(),
        Some(PairError::NotAvailable)
    );
    assert_eq!(
        Pairing::begin_main(guardian, 0, "Phone".into(), "Ana".into(), PARAMS).err(),
        Some(PairError::NotAvailable)
    );
}

#[test]
fn a_decoy_guardian_pairs_like_the_real_one() {
    // A decoy that refused to pair would tell an observer which password was typed.
    let decoy = decoy_of_a_guardian();
    assert!(Pairing::begin_guardian(decoy, "Phone".into()).is_ok());
}

#[test]
fn a_locked_session_cannot_pair() {
    let wallet = phone(SlotMode::Wallet, 1);
    wallet.lock();
    assert_eq!(
        Pairing::begin_main(wallet, 0, "Phone".into(), "Ana".into(), PARAMS).err(),
        Some(PairError::Locked)
    );
}

#[test]
fn bad_input_is_refused_with_a_typed_error() {
    let wallet = phone(SlotMode::Wallet, 1);
    assert_eq!(
        Pairing::begin_main(wallet.clone(), 0, String::new(), "Ana".into(), PARAMS).err(),
        Some(PairError::BadLabel)
    );
    let one_day = PairParams {
        cooldown_secs: 3_600,
        ..PARAMS
    };
    assert_eq!(
        Pairing::begin_main(wallet.clone(), 0, "Phone".into(), "Ana".into(), one_day).err(),
        Some(PairError::BadParams)
    );
    assert_eq!(
        Pairing::begin_main(wallet, 1 << 31, "Phone".into(), "Ana".into(), PARAMS).err(),
        Some(PairError::NotAvailable)
    );
}

#[test]
fn frames_out_of_order_end_the_session() {
    let (main_phone, guardian_phone) = (phone(SlotMode::Wallet, 1), phone(SlotMode::Guardian, 2));
    let main =
        Pairing::begin_main(main_phone.clone(), 0, "Main".into(), "Ana".into(), PARAMS).unwrap();
    let guardian = Pairing::begin_guardian(guardian_phone.clone(), "Guardian".into()).unwrap();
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
    let (main_phone, guardian_phone) = (phone(SlotMode::Wallet, 1), phone(SlotMode::Guardian, 2));
    let main =
        Pairing::begin_main(main_phone.clone(), 0, "Main".into(), "Ana".into(), PARAMS).unwrap();
    let guardian = Pairing::begin_guardian(guardian_phone.clone(), "Guardian".into()).unwrap();
    guardian
        .accept(main.frame(main_phone.clone()).unwrap())
        .unwrap();
    main.accept(guardian.frame(guardian_phone).unwrap())
        .unwrap();
    assert_eq!(main.confirm(false).unwrap(), None);
    assert_eq!(main.code().err(), Some(PairError::Failed));
}

fn refusal(session: &Session, request: SignRequest) -> Option<SignError> {
    session
        .sign(
            request,
            vec![],
            SignContext {
                requester: Requester::Wallet,
                client_cautions: vec![],
                assets: vec![],
                head: None,
                l1_fee_estimate: None,
                intent: None,
                vaults: vec![],
                permit2_reads: vec![],
            },
            vec![0; 32],
            Confirmation::Password {
                password: PASSWORD.to_vec(),
            },
            hardware(),
        )
        .err()
}

#[test]
fn a_guardian_install_refuses_a_message_and_so_does_its_decoy() {
    let message = || SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 84_532,
        message: b"hello".to_vec(),
    };
    for session in [phone(SlotMode::Guardian, 2), decoy_of_a_guardian()] {
        assert_eq!(
            refusal(&session, message()),
            Some(SignError::Refused {
                reasons: vec![ReasonCode::SafeNotPaired]
            })
        );
    }
}

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! A withdrawal both owners sign, handed between two real sessions as text frames: the main
//! phone signs and sends, the guardian verifies, shows what the core summarises from the same
//! bytes, signs and answers, and the main phone assembles what the Safe would accept.

use std::sync::Arc;

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use vigil_core_ffi::{
    Confirmation, Frame, GuardianKey, HardwareBinding, HardwareError, HardwareKind, KdfParams,
    PairError, PairKey, PairParams, PairedRecord, Pairing, PolicyOutcome, Requester, SafeOperation,
    SafeSignature, SafeTx, Seed, Session, SignContext, SignError, SignRequest, Signer, SlotId,
    SlotMode, Summary, VaultConfig, VaultKey, VaultParams, VaultRef, book_empty, book_forget,
    book_paired, book_provisional, frame_decode, frame_encode, pair_release_reply,
    pair_sign_release_request, pair_verify_release_reply, pair_verify_release_request, provision,
    safe_exec_call, safe_tx_hash, unlock, vault_plan,
};

const PASSWORD: &[u8] = b"plum orbit cascade 48";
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
const SIGNER: Signer = Signer::Derived { index: 0 };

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

fn phone(mode: SlotMode, entropy: u8) -> Arc<Session> {
    let hardware = || -> Arc<dyn HardwareBinding> { Arc::new(Android) };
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

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn across(frame: Frame) -> Frame {
    frame_decode(frame_encode(frame).unwrap(), now()).unwrap()
}

struct Pair {
    main: Arc<Session>,
    guardian: Arc<Session>,
    main_record: PairedRecord,
    guardian_record: PairedRecord,
    /// The guardian's book, holding the vault as a provisional pin.
    guardian_book: Vec<u8>,
    config: VaultConfig,
}

fn paired(main_entropy: u8, guardian_entropy: u8) -> Pair {
    let (main, guardian) = (
        phone(SlotMode::Wallet, main_entropy),
        phone(SlotMode::Guardian, guardian_entropy),
    );
    let pairing =
        Pairing::begin_main(main.clone(), 0, "Main".into(), "Ana".into(), PARAMS).unwrap();
    let other = Pairing::begin_guardian(guardian.clone(), "Guardian".into()).unwrap();
    other
        .accept(across(pairing.frame(main.clone()).unwrap()))
        .unwrap();
    pairing
        .accept(across(other.frame(guardian.clone()).unwrap()))
        .unwrap();
    other
        .accept(across(pairing.frame(main.clone()).unwrap()))
        .unwrap();
    assert_eq!(pairing.code().unwrap(), other.code().unwrap());
    let main_record = pairing.confirm(true).unwrap().unwrap();
    let guardian_record = other.confirm(true).unwrap().unwrap();
    let config = vault_plan(VaultParams {
        chain_id: PARAMS.chain_id,
        owner: main_record.own.clone(),
        guardian: main_record.peer.clone(),
        cooldown_secs: PARAMS.cooldown_secs,
        salt: vec![5; 32],
    })
    .unwrap()
    .config;
    Pair {
        main,
        guardian,
        guardian_book: guardian_book(&guardian_record, &config),
        main_record,
        guardian_record,
        config,
    }
}

/// The book only checks that the key's address is the one the pairing proved; which key the
/// session derives it from is the session's concern, so any index stands in here.
fn guardian_book(record: &PairedRecord, config: &VaultConfig) -> Vec<u8> {
    let key = PairKey::Guardian {
        key: GuardianKey::Tree { index: 0 },
        address: record.own.clone(),
    };
    let book = book_paired(book_empty(), record.clone(), key).unwrap();
    book_provisional(book, record.transcript.clone(), vault_ref(config)).unwrap()
}

fn vault_ref(config: &VaultConfig) -> VaultRef {
    VaultRef {
        chain_id: config.chain_id,
        safe: config.safe.clone(),
        delay: config.delay.clone(),
        canceller: config.canceller.clone(),
        guardian: config.guardian.clone(),
        owner: config.owner.clone(),
    }
}

fn context(config: &VaultConfig) -> SignContext {
    SignContext {
        requester: Requester::Wallet,
        client_cautions: vec![],
        assets: vec![],
        head: None,
        l1_fee_estimate: None,
        intent: None,
        vaults: vec![vault_ref(config)],
        permit2_reads: vec![],
    }
}

fn withdrawal(config: &VaultConfig) -> SafeTx {
    SafeTx {
        chain_id: config.chain_id,
        safe: config.safe.clone(),
        to: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8".into(),
        value: "1000000000000000".into(),
        data: vec![],
        operation: SafeOperation::Call,
        nonce: "4".into(),
    }
}

/// What the sheet does: prepare the request, then sign with the digest the core handed back.
fn signed_by(session: &Session, tx: &SafeTx, config: &VaultConfig) -> (Vec<u8>, Summary) {
    let request = SignRequest::SafeTx {
        signer: SIGNER,
        tx: tx.clone(),
        ticket: None,
    };
    let prepared = session
        .prepare(request.clone(), vec![], context(config))
        .unwrap();
    assert!(!matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    let signature = session
        .sign(
            request,
            vec![],
            context(config),
            prepared.confirm_digest,
            Confirmation::Password {
                password: PASSWORD.to_vec(),
            },
            Arc::new(Android),
        )
        .unwrap();
    (signature, prepared.summary)
}

#[test]
fn a_withdrawal_both_owners_sign_is_summarised_alike_and_assembles() {
    let pair = paired(1, 2);
    let tx = withdrawal(&pair.config);
    let (owner_signature, main_summary) = signed_by(&pair.main, &tx, &pair.config);

    let request = across(
        pair_sign_release_request(
            pair.main.clone(),
            0,
            pair.main_record.clone(),
            tx.clone(),
            owner_signature.clone(),
        )
        .unwrap(),
    );
    let seen = pair_verify_release_request(pair.guardian_book.clone(), request).unwrap();
    assert_eq!(seen.tx, tx);
    assert_eq!(seen.safe_tx_hash, safe_tx_hash(tx.clone()).unwrap());

    let (guardian_signature, guardian_summary) = signed_by(&pair.guardian, &seen.tx, &pair.config);
    // Each phone's summary is built from the same bytes; only whose key signs differs.
    assert_eq!(guardian_summary.lines, main_summary.lines);
    assert_eq!(guardian_summary.calls, main_summary.calls);
    assert_eq!(guardian_summary.vault, main_summary.vault);
    assert_eq!(guardian_summary.transaction, main_summary.transaction);
    let reply = across(
        pair_release_reply(pair.guardian_book.clone(), seen.ticket, guardian_signature).unwrap(),
    );
    let theirs = pair_verify_release_reply(pair.main_record.clone(), tx.clone(), reply).unwrap();
    let ours = SafeSignature {
        signer: pair.main_record.own.clone(),
        signature: owner_signature,
    };
    let call = safe_exec_call(
        tx,
        vec![pair.main_record.own.clone(), pair.main_record.peer.clone()],
        2,
        vec![ours, theirs],
    )
    .unwrap();
    assert_eq!(call.to, pair.config.safe);
}

#[test]
fn a_guardian_install_cannot_start_a_request_and_a_wallet_cannot_read_one() {
    let pair = paired(1, 2);
    let tx = withdrawal(&pair.config);
    let (owner_signature, _) = signed_by(&pair.main, &tx, &pair.config);
    assert_eq!(
        pair_sign_release_request(
            pair.guardian.clone(),
            0,
            pair.guardian_record.clone(),
            tx.clone(),
            owner_signature.clone(),
        )
        .err(),
        Some(PairError::NotAvailable)
    );
    let request = across(
        pair_sign_release_request(
            pair.main.clone(),
            0,
            pair.main_record.clone(),
            tx,
            owner_signature,
        )
        .unwrap(),
    );
    // The owner's book holds no vault it guards, so it reads no request.
    let owner_book = book_paired(
        book_empty(),
        pair.main_record.clone(),
        PairKey::Account { index: 0 },
    )
    .unwrap();
    assert_eq!(
        pair_verify_release_request(owner_book, request.clone()).err(),
        Some(PairError::BadParams)
    );
    assert_eq!(
        pair_verify_release_request(vec![0xff], request).err(),
        Some(PairError::NotAvailable)
    );
}

#[test]
fn a_ticket_answers_only_while_its_pairing_still_guards_the_vault() {
    let pair = paired(1, 2);
    let tx = withdrawal(&pair.config);
    let (owner_signature, _) = signed_by(&pair.main, &tx, &pair.config);
    let request = across(
        pair_sign_release_request(
            pair.main.clone(),
            0,
            pair.main_record.clone(),
            tx,
            owner_signature,
        )
        .unwrap(),
    );
    let seen = pair_verify_release_request(pair.guardian_book.clone(), request).unwrap();
    assert_eq!(
        seen.ticket.vault(),
        VaultKey {
            chain_id: pair.config.chain_id,
            safe: pair.config.safe.clone(),
        }
    );
    assert!(seen.ticket.expires_at() > now());
    let (guardian_signature, _) = signed_by(&pair.guardian, &seen.tx, &pair.config);
    let forgotten = book_forget(pair.guardian_book.clone(), seen.ticket.vault()).unwrap();
    assert_eq!(
        pair_release_reply(forgotten, seen.ticket.clone(), guardian_signature.clone()).err(),
        Some(PairError::NotAvailable)
    );
    // A signature by any other key is not the guardian's answer.
    let (owner_signature, _) = signed_by(&pair.main, &seen.tx, &pair.config);
    assert_eq!(
        pair_release_reply(
            pair.guardian_book.clone(),
            seen.ticket.clone(),
            owner_signature
        )
        .err(),
        Some(PairError::BadSignature)
    );
    assert!(pair_release_reply(pair.guardian_book, seen.ticket, guardian_signature).is_ok());
}

#[test]
fn a_locked_wallet_signs_no_request() {
    let pair = paired(1, 2);
    let tx = withdrawal(&pair.config);
    let (owner_signature, _) = signed_by(&pair.main, &tx, &pair.config);
    pair.main.lock();
    assert_eq!(
        pair_sign_release_request(
            pair.main.clone(),
            0,
            pair.main_record.clone(),
            tx,
            owner_signature
        )
        .err(),
        Some(PairError::Locked)
    );
}

#[test]
fn malformed_input_is_refused_with_a_typed_error() {
    let pair = paired(1, 2);
    let tx = withdrawal(&pair.config);
    assert_eq!(
        pair_sign_release_request(
            pair.main.clone(),
            0,
            pair.main_record.clone(),
            tx.clone(),
            vec![1; 64]
        )
        .err(),
        Some(PairError::BadFrame)
    );
    let mut bad = tx;
    bad.value = "1.5".into();
    assert_eq!(
        pair_sign_release_request(pair.main.clone(), 0, pair.main_record, bad, vec![27; 65]).err(),
        Some(PairError::BadFrame)
    );
}

#[test]
fn a_guardian_refuses_to_sign_for_a_vault_that_names_another_guardian() {
    let pair = paired(1, 2);
    let tx = withdrawal(&pair.config);
    let mut elsewhere = pair.config.clone();
    elsewhere.guardian = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8".into();
    let request = SignRequest::SafeTx {
        signer: SIGNER,
        tx,
        ticket: None,
    };
    // Whatever the summary says, the core's own check at signing refuses a vault that does not
    // record this install as its guardian, even with the digest the core itself produced.
    let digest = pair
        .guardian
        .prepare(request.clone(), vec![], context(&elsewhere))
        .map_or_else(|_| vec![0; 32], |prepared| prepared.confirm_digest);
    assert!(matches!(
        pair.guardian.sign(
            request,
            vec![],
            context(&elsewhere),
            digest,
            Confirmation::Password {
                password: PASSWORD.to_vec()
            },
            Arc::new(Android),
        ),
        Err(SignError::Refused { .. })
    ));
}

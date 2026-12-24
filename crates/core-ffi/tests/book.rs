#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! The pairing book across the native boundary: bytes in, one transition, bytes out, with every
//! malformed value refused by type before the core sees it.

use std::sync::Arc;

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use vigil_core_ffi::{
    BookError, HardwareBinding, HardwareError, HardwareKind, KdfParams, PairKey, PairParams,
    PairRole, PairedRecord, PinState, ReasonCode, Seed, Session, SignError, SlotId, VaultKey,
    VaultParams, VaultRef, VaultRole, book_abandon, book_delay_nonce_reads, book_empty,
    book_forget, book_from_record_json, book_handing_over, book_paired, book_planned, book_record,
    book_renamed, book_replace_guardian, book_slot_plan, book_view, provision, unlock, vault_plan,
};

const PASSWORD: &[u8] = b"plum orbit cascade 48";
const CHAIN: u64 = 84_532;
const OWNER: &str = "0x3C9229289a6125F7FdF1885A77BB12C37A8d3B4A";
const GUARDIAN: &str = "0x27B1fDb04752bBc536007a920D24ACB045561c26";
const DELAY: &str = "0x8617E340B3D01FA5F11F306F4090FD50E238070D";
const CANCELLER: &str = "0xde709f2102306220921060314715629080e2fb77";
const SAFE: &str = "0x0000000000000000000000000000000000001000";

/// A guardian's old record with two unchecked pins, as the app stored it before the book.
const GUARDIAN_RECORD: &str = r#"{"vaults":[{"chainId":"84532","safe":"0x0000000000000000000000000000000000001000","delay":"0x8617E340B3D01FA5F11F306F4090FD50E238070D","canceller":"0xde709f2102306220921060314715629080e2fb77","guardian":"0x27b1fdb04752bbc536007a920d24acb045561c26","owner":"0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a"},{"chainId":"84532","safe":"0x0000000000000000000000000000000000001001","delay":"0x8617E340B3D01FA5F11F306F4090FD50E238070D","canceller":"0xde709f2102306220921060314715629080e2fb77","guardian":"0x27b1fdb04752bbc536007a920d24acb045561c26","owner":"0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a"}],"peer":{"role":"guardian","own":"0x27b1fdb04752bbc536007a920d24acb045561c26","peer":"0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a","peerLabel":"Phone","chainId":"84532","cooldownSecs":"86400","expirationSecs":"604800","createdAt":"1765000000","account":"0","peerPubkey":"021111111111111111111111111111111111111111111111111111111111111111","transcript":"abababababababababababababababababababababababababababababababab"},"provisional":["84532:0x0000000000000000000000000000000000001000","84532:0x0000000000000000000000000000000000001001"]}"#;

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

fn phone() -> Arc<Session> {
    let hardware: Arc<dyn HardwareBinding> = Arc::new(Android);
    let provisioned = provision(
        Seed::from_entropy(vec![0x7f; 16]).unwrap(),
        PASSWORD.to_vec(),
        KdfParams {
            memory_kib: 65_536,
            iterations: 3,
            parallelism: 1,
        },
        None,
        None,
        Arc::clone(&hardware),
    )
    .unwrap();
    unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a,
        provisioned.slot_b,
        hardware,
    )
    .unwrap()
}

fn guardian_book() -> Vec<u8> {
    book_from_record_json(GUARDIAN_RECORD.as_bytes().to_vec(), vec![]).unwrap()
}

fn guarded_vault() -> VaultKey {
    VaultKey {
        chain_id: CHAIN,
        safe: SAFE.into(),
    }
}

fn owner_record() -> PairedRecord {
    PairedRecord {
        role: PairRole::Main,
        own: OWNER.into(),
        peer: GUARDIAN.into(),
        peer_pubkey: [vec![2], vec![0x11; 32]].concat(),
        peer_label: "Guardian".into(),
        owner_name: "Ana".into(),
        params: PairParams {
            chain_id: CHAIN,
            cooldown_secs: 172_800,
            expiration_secs: 604_800,
        },
        created_at: 1_765_000_000,
        transcript: vec![7; 32],
    }
}

#[test]
fn an_empty_book_holds_nothing_and_still_reads_every_slot() {
    let view = book_view(book_empty()).unwrap();
    assert!(view.pairings.is_empty() && view.vaults.is_empty() && view.successors.is_empty());
    let plan = book_slot_plan(book_empty(), CHAIN).unwrap();
    assert_eq!(plan.slots.len(), 12);
    assert!(plan.slots.iter().all(|slot| !slot.real));
    assert_eq!(plan.reserves.len(), 8);
}

#[test]
fn an_old_guardian_record_converts_to_a_book_with_the_same_pins() {
    let book = guardian_book();
    let view = book_view(book.clone()).unwrap();
    assert_eq!(view.pairings.len(), 1);
    assert_eq!(view.pairings[0].role, VaultRole::Guardian);
    assert_eq!(view.vaults.len(), 2);
    assert!(
        view.vaults
            .iter()
            .all(|vault| vault.state == PinState::Provisional
                && vault.role == VaultRole::Guardian
                && vault.vault.role == VaultRole::Guardian
                && vault.legacy_key)
    );
    let plan = book_slot_plan(book.clone(), CHAIN).unwrap();
    assert_eq!(plan.slots.len(), 12);
    assert_eq!(plan.slots.iter().filter(|slot| slot.real).count(), 2);
    assert!(
        plan.reserves
            .iter()
            .any(|reserve| reserve.eq_ignore_ascii_case(GUARDIAN))
    );
    let record = book_record(book, view.pairings[0].id.clone()).unwrap();
    assert!(record.own.eq_ignore_ascii_case(GUARDIAN));
    assert_eq!(record.transcript, vec![0xab; 32]);
}

#[test]
fn a_record_that_does_not_convert_exactly_is_unreadable_never_empty() {
    let damaged = GUARDIAN_RECORD.replace("\"84532\",\"safe", "\"84532 \",\"safe");
    assert_eq!(
        book_from_record_json(damaged.into_bytes(), vec![]).err(),
        Some(BookError::Unreadable)
    );
    assert_eq!(
        book_from_record_json(GUARDIAN_RECORD.as_bytes().to_vec(), vec!["0x12".into()]).err(),
        Some(BookError::Malformed)
    );
}

#[test]
fn bytes_that_are_not_a_book_are_refused_by_every_export() {
    for bytes in [vec![], vec![0xff], [book_empty(), vec![0]].concat()] {
        assert_eq!(book_view(bytes.clone()).err(), Some(BookError::Unreadable));
        assert_eq!(
            book_abandon(bytes.clone()).err(),
            Some(BookError::Unreadable)
        );
        assert_eq!(
            book_forget(bytes, guarded_vault()).err(),
            Some(BookError::Unreadable)
        );
    }
}

#[test]
fn malformed_values_are_refused_before_the_book_is_touched() {
    let book = guardian_book();
    let bad_safe = VaultKey {
        chain_id: CHAIN,
        safe: "0x1000".into(),
    };
    assert_eq!(
        book_forget(book.clone(), bad_safe).err(),
        Some(BookError::Malformed)
    );
    assert_eq!(
        book_renamed(book, vec![0xab; 31], "Ana".into()).err(),
        Some(BookError::Malformed)
    );
}

#[test]
fn an_owner_pairing_plans_and_pins_its_vault() {
    let record = owner_record();
    let book = book_paired(book_empty(), record.clone(), PairKey::Account { index: 0 }).unwrap();
    assert_eq!(
        book_paired(book.clone(), record.clone(), PairKey::Account { index: 0 }).err(),
        Some(BookError::AlreadyPaired)
    );
    let book = book_planned(book, record.transcript.clone(), vec![5; 32]).unwrap();
    let config = vault_plan(VaultParams {
        chain_id: CHAIN,
        owner: OWNER.into(),
        guardian: GUARDIAN.into(),
        cooldown_secs: 172_800,
        salt: vec![5; 32],
    })
    .unwrap()
    .config;
    let pin = VaultRef {
        role: VaultRole::Owner,
        chain_id: CHAIN,
        safe: config.safe.clone(),
        delay: config.delay.clone(),
        canceller: config.canceller.clone(),
        guardian: config.guardian.clone(),
        owner: config.owner.clone(),
    };
    let session = phone();
    let mut other = pin.clone();
    other.safe = SAFE.into();
    assert_eq!(
        session
            .book_provisional(book.clone(), record.transcript.clone(), other)
            .err(),
        Some(BookError::Mismatch)
    );
    // A pin handed in for the other role is refused before the book is asked.
    let as_guardian = VaultRef {
        role: VaultRole::Guardian,
        ..pin.clone()
    };
    assert_eq!(
        session
            .book_provisional(book.clone(), record.transcript.clone(), as_guardian)
            .err(),
        Some(BookError::Mismatch)
    );
    let book = session
        .book_provisional(book, record.transcript.clone(), pin.clone())
        .unwrap();
    let view = book_view(book.clone()).unwrap();
    assert_eq!(view.vaults.len(), 1);
    assert_eq!(view.vaults[0].role, VaultRole::Owner);
    assert_eq!(view.vaults[0].vault, pin);
    // A provisional vault that is abandoned before it reaches the chain leaves nothing.
    let view = book_view(book_abandon(book).unwrap()).unwrap();
    assert!(view.vaults.is_empty() && view.pairings.is_empty());
}

#[test]
fn a_guardian_reads_the_delay_counters_of_a_vault_it_guards() {
    let book = guardian_book();
    let reads = book_delay_nonce_reads(book.clone(), guarded_vault()).unwrap();
    assert_eq!(reads.len(), 2);
    assert!(reads.iter().all(|call| call.to.eq_ignore_ascii_case(DELAY)));
    let forgotten = book_forget(book, guarded_vault()).unwrap();
    assert_eq!(
        book_delay_nonce_reads(forgotten, guarded_vault()).err(),
        Some(BookError::NotPaired)
    );
}

fn guarded_pin() -> VaultRef {
    VaultRef {
        role: VaultRole::Guardian,
        chain_id: CHAIN,
        safe: SAFE.into(),
        delay: DELAY.into(),
        canceller: "0x0000000000000000000000000000000000004444".into(),
        guardian: "0x0000000000000000000000000000000000005555".into(),
        owner: OWNER.into(),
    }
}

#[test]
fn a_replacement_pin_must_name_the_role_of_its_side() {
    let as_owner = VaultRef {
        role: VaultRole::Owner,
        ..guarded_pin()
    };
    assert_eq!(
        book_handing_over(guardian_book(), guarded_vault(), as_owner, "3".into()).err(),
        Some(BookError::Mismatch)
    );
}

fn refused_with(error: Option<SignError>, code: ReasonCode) -> bool {
    matches!(error, Some(SignError::Refused { reasons }) if reasons == vec![code])
}

#[test]
fn the_owner_replacement_needs_an_owned_vault_the_chain_has_shown() {
    let successor = PairedRecord {
        peer: "0x0000000000000000000000000000000000005555".into(),
        transcript: vec![8; 32],
        ..owner_record()
    };
    let replace = |book: Vec<u8>, vault: VaultKey| {
        book_replace_guardian(
            book,
            vault,
            successor.clone(),
            vec![OWNER.into(), GUARDIAN.into()],
            vec![DELAY.into(), CANCELLER.into()],
            "3".into(),
        )
        .err()
    };
    // A vault this phone guards is not its own to hand to another guardian.
    assert!(refused_with(
        replace(guardian_book(), guarded_vault()),
        ReasonCode::SafeNotPaired
    ));
    assert!(refused_with(
        replace(vec![0xff], guarded_vault()),
        ReasonCode::MalformedInput
    ));
    let bad_safe = VaultKey {
        chain_id: CHAIN,
        safe: "0x1000".into(),
    };
    assert!(refused_with(
        replace(book_empty(), bad_safe),
        ReasonCode::MalformedInput
    ));
}

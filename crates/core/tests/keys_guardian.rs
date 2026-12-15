#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! A guardian install signs the canceller call and Safe transactions of its own paired vaults
//! and nothing else, and its decoy behaves the same way, because no code path may branch on the
//! persona. A wallet install is untouched.

mod keys_support;

use alloy_primitives::{Address, U256, hex, keccak256};
use alloy_rlp::{Encodable, Header};
use keys_support::*;
use sha2::{Digest, Sha256};
use vigil_core::keys::{Confirmation, DEVICE_FLOOR, Session, SlotMode, provision, unlock};
use vigil_core::pairing::{PairError, PairParams, PairRole, Pairing};
use vigil_core::policy::{SignRequest, Signer, VaultRef, signing_digest};
use vigil_core::signing::{ConfirmGate, SignFailure};
use vigil_core::vault::{Operation, SafeTx, VaultParams};
use zeroize::Zeroizing;

const CANCELLER: [u8; 20] = [0xca; 20];

/// The policy layer's stand-in, holding the vaults this install is paired for.
struct Gate(Vec<VaultRef>);

fn paired(guardian: Address) -> VaultRef {
    VaultRef {
        chain_id: 84_532,
        safe: Address::from([1; 20]),
        delay: Address::from([3; 20]),
        canceller: Address::from(CANCELLER),
        guardian,
        owner: Address::from([0x0a; 20]),
    }
}

impl Gate {
    /// The vault as this phone recorded it when it paired as the guardian.
    fn recorded_by(phone: &Phone) -> Self {
        Self(vec![paired(own_address(phone))])
    }
}

fn own_address(phone: &Phone) -> Address {
    phone
        .session
        .signer_address(Signer::Derived { index: 0 })
        .unwrap()
}

impl ConfirmGate for Gate {
    type Denied = &'static str;

    fn vaults(&self) -> &[VaultRef] {
        &self.0
    }

    fn confirm_digest(
        &self,
        request: &SignRequest,
        signer: Address,
    ) -> Result<[u8; 32], &'static str> {
        let mut hasher = Sha256::new();
        hasher.update(signing_digest(request));
        hasher.update(signer.as_slice());
        Ok(hasher.finalize().into())
    }
}

struct Phone {
    hardware: TestHardware,
    session: Session,
}

fn open(mode: SlotMode, decoy: bool) -> Phone {
    let hardware = TestHardware::android();
    let provisioned = provision(
        &entropy(),
        mode,
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let session = if decoy {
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
        unlock(
            SECOND_PASSWORD,
            &provisioned.slot_a,
            &sealed.slot,
            &hardware,
        )
        .unwrap()
    } else {
        unlock(
            PASSWORD,
            &provisioned.slot_a,
            &provisioned.slot_b,
            &hardware,
        )
        .unwrap()
    };
    Phone { hardware, session }
}

fn transaction(to: Option<[u8; 20]>, value: u64, data: &[u8]) -> Vec<u8> {
    transaction_on(84_532, to, value, data)
}

fn transaction_on(chain_id: u64, to: Option<[u8; 20]>, value: u64, data: &[u8]) -> Vec<u8> {
    let mut fields = Vec::new();
    chain_id.encode(&mut fields);
    3u64.encode(&mut fields);
    1_000_000_000u64.encode(&mut fields);
    30_000_000_000u64.encode(&mut fields);
    100_000u64.encode(&mut fields);
    match to {
        Some(to) => to.as_slice().encode(&mut fields),
        None => fields.push(0x80),
    }
    value.encode(&mut fields);
    data.encode(&mut fields);
    fields.push(0xc0);
    let mut out = vec![0x02];
    Header {
        list: true,
        payload_length: fields.len(),
    }
    .encode(&mut out);
    out.extend_from_slice(&fields);
    out
}

fn cancel_data(nonce: u64) -> Vec<u8> {
    let mut data = keccak256("cancel(uint256)")[..4].to_vec();
    data.extend_from_slice(&U256::from(nonce).to_be_bytes::<32>());
    data
}

fn request(tx: Vec<u8>) -> SignRequest {
    SignRequest::Transaction {
        signer: Signer::Derived { index: 0 },
        chain_id: 84_532,
        tx,
    }
}

fn safe_request() -> SignRequest {
    safe_request_for(Signer::Derived { index: 0 })
}

fn safe_request_for(signer: Signer) -> SignRequest {
    SignRequest::SafeTx {
        signer,
        tx: SafeTx {
            chain_id: 84_532,
            safe: Address::from([1; 20]),
            to: Address::from([2; 20]),
            value: U256::ZERO,
            data: Vec::new(),
            operation: Operation::Call,
            nonce: U256::ZERO,
        },
        ticket: None,
    }
}

fn try_sign(phone: &Phone, request: &SignRequest) -> Result<Vec<u8>, SignFailure<&'static str>> {
    try_sign_with(phone, request, &Gate::recorded_by(phone))
}

fn try_sign_as(
    phone: &Phone,
    request: &SignRequest,
    password: &[u8],
    gate: &Gate,
) -> Result<Vec<u8>, SignFailure<&'static str>> {
    let signer = phone.session.signer_address(request.signer());
    let signer = signer.unwrap_or(Address::ZERO);
    let confirmed = gate.confirm_digest(request, signer).unwrap();
    phone.session.sign(
        request,
        gate,
        &confirmed,
        &Confirmation::Password {
            password: Zeroizing::new(password.to_vec()),
        },
        &phone.hardware,
    )
}

fn try_sign_with(
    phone: &Phone,
    request: &SignRequest,
    gate: &Gate,
) -> Result<Vec<u8>, SignFailure<&'static str>> {
    let signer = phone.session.signer_address(request.signer());
    let signer = signer.unwrap_or(Address::ZERO);
    let confirmed = gate.confirm_digest(request, signer).unwrap();
    phone.session.sign(
        request,
        gate,
        &confirmed,
        &Confirmation::Password {
            password: Zeroizing::new(PASSWORD.to_vec()),
        },
        &phone.hardware,
    )
}

fn refused(phone: &Phone, request: &SignRequest) -> bool {
    matches!(try_sign(phone, request), Err(SignFailure::NotPaired))
}

#[test]
fn a_guardian_signs_the_cancel_call_and_safe_transactions() {
    let guardian = open(SlotMode::Guardian, false);
    let cancel = request(transaction(Some(CANCELLER), 0, &cancel_data(4)));
    assert!(try_sign(&guardian, &cancel).is_ok());
    assert!(try_sign(&guardian, &safe_request()).is_ok());
}

#[test]
fn a_guardian_signs_only_for_vaults_that_name_it_as_their_guardian() {
    let guardian = open(SlotMode::Guardian, false);
    let cancel = request(transaction(Some(CANCELLER), 0, &cancel_data(4)));
    for recorded in [Address::from([9; 20]), Address::ZERO] {
        let gate = Gate(vec![paired(recorded)]);
        for refused_request in [&cancel, &safe_request()] {
            assert!(
                matches!(
                    try_sign_with(&guardian, refused_request, &gate),
                    Err(SignFailure::NotPaired)
                ),
                "{recorded}"
            );
        }
    }
}

#[test]
fn a_guardian_signs_nothing_else() {
    let guardian = open(SlotMode::Guardian, false);
    let mut other_selector = cancel_data(4);
    other_selector[0] ^= 1;
    let mut padded = cancel_data(4);
    padded.push(0);
    let signer = Signer::Derived { index: 0 };
    for refused_request in [
        // A transfer, a plain contract call, a creation.
        request(transaction(Some(CANCELLER), 1, &[])),
        request(transaction(Some(CANCELLER), 0, &[])),
        request(transaction(Some(CANCELLER), 0, &other_selector)),
        request(transaction(Some(CANCELLER), 0, &padded)),
        request(transaction(Some(CANCELLER), 0, &cancel_data(4)[..35])),
        request(transaction(Some(CANCELLER), 1, &cancel_data(4))),
        request(transaction(None, 0, &cancel_data(4))),
        request(transaction(Some([7; 20]), 5, &hex!("a9059cbb"))),
        // Messages, typed data and a vault of its own.
        SignRequest::PersonalMessage {
            signer,
            chain_id: 84_532,
            message: b"hello".to_vec(),
        },
        SignRequest::TypedData {
            signer,
            chain_id: 84_532,
            json: b"{}".to_vec(),
        },
        SignRequest::VaultCreate {
            signer,
            params: VaultParams {
                chain_id: 84_532,
                owner: Address::from([1; 20]),
                guardian: Address::from([2; 20]),
                cooldown_secs: 172_800,
                salt: vec![0; 32],
            },
            nonce: 0,
            max_fee_per_gas: U256::from(1u8),
            max_priority_fee_per_gas: U256::from(1u8),
        },
        // Any key but its own first one.
        safe_request_for(Signer::Derived { index: 1 }),
        safe_request_for(Signer::Imported { slot: 0 }),
    ] {
        assert!(refused(&guardian, &refused_request), "{refused_request:?}");
    }
}

#[test]
fn a_guardian_refuses_before_the_policy_is_asked() {
    struct NeverAsked;
    impl ConfirmGate for NeverAsked {
        type Denied = ();
        fn confirm_digest(&self, _: &SignRequest, _: Address) -> Result<[u8; 32], ()> {
            panic!("the gate must not run for a request a guardian never signs");
        }
    }
    let guardian = open(SlotMode::Guardian, false);
    let message = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"x".to_vec(),
    };
    let result = guardian.session.sign(
        &message,
        &NeverAsked,
        &[0; 32],
        &Confirmation::Password {
            password: Zeroizing::new(PASSWORD.to_vec()),
        },
        &guardian.hardware,
    );
    assert!(matches!(result, Err(SignFailure::NotPaired)));
}

#[test]
fn the_decoy_of_a_guardian_signs_for_its_own_paired_vaults_and_nothing_else() {
    let decoy = open(SlotMode::Guardian, true);
    let cancel = request(transaction(Some(CANCELLER), 0, &cancel_data(4)));
    assert!(try_sign_as(&decoy, &cancel, SECOND_PASSWORD, &Gate::recorded_by(&decoy)).is_ok());
    // A vault it did not pair is refused, as for the real persona.
    let stranger = Gate(vec![paired(Address::from([9; 20]))]);
    let refused = try_sign_as(&decoy, &cancel, SECOND_PASSWORD, &stranger);
    assert!(matches!(refused, Err(SignFailure::NotPaired)));
    let transfer = request(transaction(Some([7; 20]), 5, &[]));
    assert!(matches!(
        try_sign_as(
            &decoy,
            &transfer,
            SECOND_PASSWORD,
            &Gate::recorded_by(&decoy)
        ),
        Err(SignFailure::NotPaired)
    ));
}

#[test]
fn a_wallet_is_not_held_to_the_guardian_rules() {
    let wallet = open(SlotMode::Wallet, false);
    let transfer = request(transaction(Some([7; 20]), 5, &[]));
    assert!(try_sign(&wallet, &transfer).is_ok());
    let message = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 1,
        message: b"x".to_vec(),
    };
    assert!(try_sign(&wallet, &message).is_ok());
}

#[test]
fn pairing_roles_follow_the_install_mode() {
    let wallet = open(SlotMode::Wallet, false);
    let guardian = open(SlotMode::Guardian, false);
    let decoy = open(SlotMode::Guardian, true);
    assert!(wallet.session.pairing_signer(PairRole::Main, 0).is_ok());
    assert!(
        guardian
            .session
            .pairing_signer(PairRole::Guardian, 0)
            .is_ok()
    );
    assert!(decoy.session.pairing_signer(PairRole::Guardian, 0).is_ok());
    for (phone, role) in [
        (&wallet, PairRole::Guardian),
        (&guardian, PairRole::Main),
        (&decoy, PairRole::Main),
    ] {
        assert_eq!(
            phone.session.pairing_signer(role, 0).err(),
            Some(PairError::NotAvailable)
        );
    }
}

#[test]
fn phones_made_from_one_recovery_phrase_cannot_pair() {
    let wallet = open(SlotMode::Wallet, false);
    let guardian = open(SlotMode::Guardian, false);
    let main_signer = wallet.session.pairing_signer(PairRole::Main, 0).unwrap();
    let guardian_signer = guardian
        .session
        .pairing_signer(PairRole::Guardian, 0)
        .unwrap();
    // Both installs were made from the same recovery phrase, so the two keys are equal and a
    // pairing between them must be refused rather than produce a one-key vault.
    let params = PairParams {
        chain_id: 84_532,
        cooldown_secs: 172_800,
        expiration_secs: 604_800,
    };
    let mut main = Pairing::begin_main(&main_signer, "Main", "", params, 100).unwrap();
    let mut other = Pairing::begin_guardian(&guardian_signer, "Guard", 100).unwrap();
    let commit = main.frame(&main_signer, 100).unwrap();
    other.accept(commit, 100).unwrap();
    let answer = other.frame(&guardian_signer, 100).unwrap();
    assert_eq!(main.accept(answer, 100).err(), Some(PairError::SameKey));
}

#[test]
fn two_real_sessions_with_different_phrases_pair() {
    let hardware = TestHardware::android();
    let other_entropy = vigil_core::derivation::Entropy::from_bytes(&[0x42; 16]).unwrap();
    let provisioned = provision(
        &other_entropy,
        SlotMode::Guardian,
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let guardian = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let wallet = open(SlotMode::Wallet, false);
    let main_signer = wallet.session.pairing_signer(PairRole::Main, 0).unwrap();
    let guardian_signer = guardian.pairing_signer(PairRole::Guardian, 0).unwrap();
    let params = PairParams {
        chain_id: 84_532,
        cooldown_secs: 172_800,
        expiration_secs: 604_800,
    };
    let mut main = Pairing::begin_main(&main_signer, "Main", "", params, 100).unwrap();
    let mut other = Pairing::begin_guardian(&guardian_signer, "Guard", 100).unwrap();
    let commit = main.frame(&main_signer, 100).unwrap();
    other.accept(commit, 100).unwrap();
    let answer = other.frame(&guardian_signer, 100).unwrap();
    main.accept(answer, 100).unwrap();
    let reveal = main.frame(&main_signer, 100).unwrap();
    other.accept(reveal, 100).unwrap();
    assert_eq!(main.code(100).unwrap(), other.code(100).unwrap());
    let record = main.confirm(true, 100).unwrap().unwrap();
    assert_eq!(
        record.own.to_checksum(None),
        wallet.session.address(0).unwrap()
    );
    assert_eq!(record.peer.to_checksum(None), guardian.address(0).unwrap());
}

fn cancel_to(to: [u8; 20], chain_id: u64) -> SignRequest {
    SignRequest::Transaction {
        signer: Signer::Derived { index: 0 },
        chain_id,
        tx: transaction_on(chain_id, Some(to), 0, &cancel_data(4)),
    }
}

#[test]
fn a_cancel_to_a_stranger_is_refused() {
    let guardian = open(SlotMode::Guardian, false);
    assert!(refused(&guardian, &cancel_to([0xdd; 20], 84_532)));
    assert!(try_sign(&guardian, &cancel_to(CANCELLER, 84_532)).is_ok());
}

#[test]
fn the_right_selector_on_the_wrong_chain_is_refused() {
    let guardian = open(SlotMode::Guardian, false);
    assert!(refused(&guardian, &cancel_to(CANCELLER, 8_453)));
}

#[test]
fn a_safe_transaction_for_an_unpaired_safe_is_refused() {
    let guardian = open(SlotMode::Guardian, false);
    let SignRequest::SafeTx {
        signer,
        mut tx,
        ticket,
    } = safe_request()
    else {
        return;
    };
    tx.safe = Address::from([9; 20]);
    assert!(refused(
        &guardian,
        &SignRequest::SafeTx {
            signer,
            tx: tx.clone(),
            ticket: ticket.clone()
        }
    ));
    tx.safe = Address::from([1; 20]);
    tx.chain_id = 8_453;
    assert!(refused(
        &guardian,
        &SignRequest::SafeTx { signer, tx, ticket }
    ));
}

#[test]
fn a_guardian_with_no_paired_vault_signs_nothing() {
    let guardian = open(SlotMode::Guardian, false);
    let unpaired = Gate(Vec::new());
    for request in [cancel_to(CANCELLER, 84_532), safe_request()] {
        assert!(matches!(
            try_sign_with(&guardian, &request, &unpaired),
            Err(SignFailure::NotPaired)
        ));
    }
}

#[test]
fn a_wallet_never_signs_a_call_to_a_canceller() {
    let wallet = open(SlotMode::Wallet, false);
    assert!(refused(&wallet, &cancel_to(CANCELLER, 84_532)));
    // The same address on a chain where it is not a canceller of this install's vaults.
    assert!(try_sign(&wallet, &cancel_to(CANCELLER, 8_453)).is_ok());
    assert!(try_sign(&wallet, &cancel_to([0xdd; 20], 84_532)).is_ok());
    assert!(try_sign_with(&wallet, &cancel_to(CANCELLER, 84_532), &Gate(Vec::new())).is_ok());
}

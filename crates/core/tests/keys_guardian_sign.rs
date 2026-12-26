#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! A guardian key signs exactly three kinds of transaction, each built by the core from the
//! pairing book's pin: the vault's `cancel`, a release its owner asked for, and a sweep of the
//! guardian account to one of this persona's wallet accounts. The generic path never produces a
//! signature that recovers to a guardian address, whatever it is asked.

mod keys_support;

use std::sync::OnceLock;

use alloy_primitives::{Address, U256, keccak256};
use alloy_rlp::Header;
use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use keys_support::*;
use proptest::prelude::*;
use sha2::{Digest, Sha256};
use vigil_core::decode::transaction_fields;
use vigil_core::derivation::Entropy;
use vigil_core::keys::{
    Confirmation, DEVICE_FLOOR, GuardianKey, GuardingBook, Session, provision, unlock,
};
use vigil_core::pairing::{
    BookError, DelayReads, Frame, PairKey, PairParams, PairedRecord, Pairing, PairingBook,
    PairingId, VaultKey, release_request,
};
use vigil_core::policy::{SignRequest, Signer, VaultRef, VaultRole, signing_digest};
use vigil_core::signing::{
    ConfirmGate, FeeInput, GuardedVault, GuardedVaults, GuardianError, PairSignerKey, SignFailure,
    sign_digest,
};
use vigil_core::vault::{Operation, SafeTx, VaultSnapshot, safe_tx_hash};
use zeroize::Zeroizing;

const CHAIN: u64 = 84_532;
const SAFE: Address = Address::new([1; 20]);
const CANCELLER: Address = Address::new([0xca; 20]);
const TREE: GuardianKey = GuardianKey::Tree { index: 5 };

/// The policy layer's stand-in: a digest of the request and the signer, nothing refused.
struct Gate;

impl ConfirmGate for Gate {
    type Denied = ();

    fn confirm_digest(&self, request: &SignRequest, signer: Address) -> Result<[u8; 32], ()> {
        let mut hasher = Sha256::new();
        hasher.update(signing_digest(request));
        hasher.update(signer.as_slice());
        Ok(hasher.finalize().into())
    }
}

struct Book(Vec<GuardedVault>);

impl GuardingBook for Book {
    fn needs_guardian_words(&self) -> bool {
        self.0.iter().any(|pin| pin.active)
    }
}

impl GuardedVaults for Book {
    fn guarded_vault(&self, vault: VaultKey) -> Option<GuardedVault> {
        self.0
            .iter()
            .find(|pin| pin.vault.chain_id == vault.chain_id && pin.vault.safe == vault.safe)
            .cloned()
    }
}

struct Guardian {
    hardware: TestHardware,
    session: Session,
}

fn guardian() -> Guardian {
    let hardware = TestHardware::android();
    let provisioned = provision(
        &Entropy::from_bytes(&[0x42; 16]).unwrap(),
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    Guardian { hardware, session }
}

fn wallet() -> Session {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap()
}

const PARAMS: PairParams = PairParams {
    chain_id: CHAIN,
    cooldown_secs: 172_800,
    expiration_secs: 604_800,
};

/// A completed pairing between `main` account 1 and the guardian's `TREE` key.
fn pair(main: &Session, guardian: &Session) -> (PairedRecord, PairedRecord) {
    let main_signer = main
        .pairing_signer(PairSignerKey::Account { index: 1 })
        .unwrap();
    let guardian_signer = guardian
        .pairing_signer(PairSignerKey::Guardian(TREE))
        .unwrap();
    let mut a = Pairing::begin_main(&main_signer, "Main", "", PARAMS, 100).unwrap();
    let mut b = Pairing::begin_guardian(&guardian_signer, "Guard", 100).unwrap();
    b.accept(a.frame(&main_signer, 100).unwrap(), 100).unwrap();
    a.accept(b.frame(&guardian_signer, 100).unwrap(), 100)
        .unwrap();
    b.accept(a.frame(&main_signer, 100).unwrap(), 100).unwrap();
    (
        a.confirm(true, 100).unwrap().unwrap(),
        b.confirm(true, 100).unwrap().unwrap(),
    )
}

fn pin(guardian: &Session, owner: Address, pairing: PairedRecord, active: bool) -> GuardedVault {
    GuardedVault {
        vault: VaultRef {
            role: VaultRole::Guardian,
            chain_id: CHAIN,
            safe: SAFE,
            delay: Address::new([3; 20]),
            canceller: CANCELLER,
            guardian: guardian.guardian_address(TREE).unwrap(),
            owner,
        },
        key: TREE,
        active,
        pairing,
    }
}

fn book(g: &Guardian, active: bool) -> Book {
    let main = wallet();
    let (_, record) = pair(&main, &g.session);
    let owner = main.signer_address(Signer::Derived { index: 1 }).unwrap();
    Book(vec![pin(&g.session, owner, record, active)])
}

const VAULT: VaultKey = VaultKey {
    chain_id: CHAIN,
    safe: SAFE,
};

const FEE: FeeInput = FeeInput {
    nonce: 7,
    max_fee_per_gas: U256::from_limbs([2_000_000_000, 0, 0, 0]),
    max_priority_fee_per_gas: U256::from_limbs([1_000_000_000, 0, 0, 0]),
    gas_limit: 60_000,
};

fn reads(tx_nonce: u64, queue_nonce: u64) -> DelayReads {
    DelayReads {
        tx_nonce: U256::from(tx_nonce).to_be_bytes::<32>().to_vec(),
        queue_nonce: U256::from(queue_nonce).to_be_bytes::<32>().to_vec(),
    }
}

fn password() -> Confirmation {
    Confirmation::Password {
        password: Zeroizing::new(PASSWORD.to_vec()),
    }
}

fn recover(hash: &[u8; 32], signature: &[u8; 65]) -> Address {
    let parsed = Signature::from_slice(&signature[..64]).unwrap();
    let id = RecoveryId::from_byte(signature[64] - 27).unwrap();
    let key = VerifyingKey::recover_from_prehash(hash, &parsed, id).unwrap();
    let point = key.to_sec1_point(false);
    Address::from_word(keccak256(&point.as_bytes()[1..]))
}

/// The sender of a signed EIP-1559 transaction whose unsigned form is `unsigned`.
fn sender(unsigned: &[u8], signed: &[u8]) -> Address {
    let mut body = &signed[1..];
    let header = Header::decode(&mut body).unwrap();
    let mut items = &body[..header.payload_length];
    let mut fields = Vec::new();
    while !items.is_empty() {
        let start = items;
        let item = Header::decode(&mut items).unwrap();
        let consumed = start.len() - items.len();
        fields.push(start[consumed..consumed + item.payload_length].to_vec());
        items = &items[item.payload_length..];
    }
    let parity = fields[9].first().copied().unwrap_or(0);
    let mut signature = [0u8; 65];
    signature[32 - fields[10].len()..32].copy_from_slice(&fields[10]);
    signature[64 - fields[11].len()..64].copy_from_slice(&fields[11]);
    signature[64] = 27 + parity;
    recover(&keccak256(unsigned).0, &signature)
}

fn sign(
    g: &Guardian,
    book: &dyn GuardedVaults,
    request: &vigil_core::signing::GuardianRequest,
) -> Result<Vec<u8>, SignFailure<()>> {
    let confirmed = Gate
        .confirm_digest(request.sign_request(), request.from())
        .unwrap();
    g.session
        .guardian_sign(book, request, &Gate, &confirmed, &password(), &g.hardware)
}

fn unsigned_tx(request: &vigil_core::signing::GuardianRequest) -> Vec<u8> {
    match request.sign_request() {
        SignRequest::Transaction { tx, .. } => tx.clone(),
        other => panic!("not a transaction: {other:?}"),
    }
}

#[test]
fn a_cancel_is_built_from_the_pin_and_signed_by_the_guardian_key() {
    let g = guardian();
    let book = book(&g, true);
    let request = g
        .session
        .guardian_cancel(&book, VAULT, U256::from(5), &reads(3, 6), FEE)
        .unwrap();
    let guardian_address = g.session.guardian_address(TREE).unwrap();
    assert_eq!(request.from(), guardian_address);
    let unsigned = unsigned_tx(&request);
    let fields = transaction_fields(&unsigned).unwrap();
    assert_eq!(fields.to, Some(CANCELLER));
    assert_eq!(fields.value, U256::ZERO);
    assert_eq!(fields.chain_id, CHAIN);
    assert_eq!(&fields.data[..4], &keccak256("cancel(uint256)")[..4]);
    assert_eq!(U256::from_be_slice(&fields.data[4..]), U256::from(5));

    let signed = sign(&g, &book, &request).unwrap();
    assert_eq!(sender(&unsigned, &signed), guardian_address);
}

#[test]
fn a_cancel_must_stop_something_that_was_queued() {
    let g = guardian();
    let book = book(&g, true);
    let cancel = |new: u64, reads: DelayReads| {
        g.session
            .guardian_cancel(&book, VAULT, U256::from(new), &reads, FEE)
            .err()
    };
    assert_eq!(cancel(3, reads(3, 6)), Some(GuardianError::NonceOutOfRange));
    assert_eq!(cancel(2, reads(3, 6)), Some(GuardianError::NonceOutOfRange));
    assert_eq!(cancel(7, reads(3, 6)), Some(GuardianError::NonceOutOfRange));
    assert_eq!(cancel(4, reads(3, 3)), Some(GuardianError::NonceOutOfRange));
    assert_eq!(cancel(4, reads(3, 4)), None);
    assert_eq!(cancel(6, reads(3, 6)), None);
    let short = DelayReads {
        tx_nonce: vec![0; 31],
        queue_nonce: vec![0; 32],
    };
    assert_eq!(cancel(4, short), Some(GuardianError::BadReads));
}

#[test]
fn only_an_active_pin_of_this_key_cancels() {
    let g = guardian();
    let inactive = book(&g, false);
    assert_eq!(
        g.session
            .guardian_cancel(&inactive, VAULT, U256::from(4), &reads(3, 6), FEE)
            .err(),
        Some(GuardianError::NotPaired)
    );
    let elsewhere = VaultKey {
        chain_id: CHAIN,
        safe: Address::new([9; 20]),
    };
    let active = book(&g, true);
    assert_eq!(
        g.session
            .guardian_cancel(&active, elsewhere, U256::from(4), &reads(3, 6), FEE)
            .err(),
        Some(GuardianError::NotPaired)
    );
    // A pin that records another guardian address is not this persona's to act on.
    let mut foreign = book(&g, true);
    foreign.0[0].vault.guardian = Address::new([0x77; 20]);
    assert_eq!(
        g.session
            .guardian_cancel(&foreign, VAULT, U256::from(4), &reads(3, 6), FEE)
            .err(),
        Some(GuardianError::NotPaired)
    );
}

#[test]
fn signing_checks_the_pin_and_the_confirmation_again() {
    let g = guardian();
    let active = book(&g, true);
    let request = g
        .session
        .guardian_cancel(&active, VAULT, U256::from(4), &reads(3, 6), FEE)
        .unwrap();
    assert_eq!(
        g.session
            .guardian_sign(&active, &request, &Gate, &[0; 32], &password(), &g.hardware)
            .err(),
        Some(SignFailure::ConfirmationInvalid)
    );
    let confirmed = Gate
        .confirm_digest(request.sign_request(), request.from())
        .unwrap();
    let wrong = Confirmation::Password {
        password: Zeroizing::new(b"not the password".to_vec()),
    };
    assert_eq!(
        g.session
            .guardian_sign(&active, &request, &Gate, &confirmed, &wrong, &g.hardware)
            .err(),
        Some(SignFailure::ConfirmationInvalid)
    );
    // The pin went inactive between the sheet and the signature.
    let inactive = Book(vec![GuardedVault {
        active: false,
        ..active.0[0].clone()
    }]);
    assert_eq!(
        sign(&g, &inactive, &request).err(),
        Some(SignFailure::NotPaired)
    );
    assert_eq!(
        sign(&g, &Book(Vec::new()), &request).err(),
        Some(SignFailure::NotPaired)
    );
}

#[test]
fn a_sweep_sends_the_balance_less_the_fee_to_an_own_wallet_account() {
    let g = guardian();
    for active in [true, false] {
        let book = book(&g, active);
        let balance = U256::from(1_000_000_000_000_000u64);
        let request = g
            .session
            .guardian_sweep(&book, VAULT, 2, balance, FEE)
            .unwrap();
        let unsigned = unsigned_tx(&request);
        let fields = transaction_fields(&unsigned).unwrap();
        let to = g
            .session
            .signer_address(Signer::Derived { index: 2 })
            .unwrap();
        assert_eq!(fields.to, Some(to));
        assert_eq!(
            fields.value,
            balance - U256::from(FEE.gas_limit) * FEE.max_fee_per_gas
        );
        assert!(fields.data.is_empty());
        let signed = sign(&g, &book, &request).unwrap();
        assert_eq!(
            sender(&unsigned, &signed),
            g.session.guardian_address(TREE).unwrap()
        );
    }
}

#[test]
fn a_sweep_needs_a_balance_above_the_fee() {
    let g = guardian();
    let book = book(&g, true);
    let fee = U256::from(FEE.gas_limit) * FEE.max_fee_per_gas;
    for balance in [U256::ZERO, fee, fee - U256::from(1)] {
        assert_eq!(
            g.session
                .guardian_sweep(&book, VAULT, 1, balance, FEE)
                .err(),
            Some(GuardianError::BalanceTooLow)
        );
    }
    assert!(
        g.session
            .guardian_sweep(&book, VAULT, 1, fee + U256::from(1), FEE)
            .is_ok()
    );
}

fn withdrawal() -> SafeTx {
    SafeTx {
        chain_id: CHAIN,
        safe: SAFE,
        to: Address::new([0x70; 20]),
        value: U256::from(1_000u64),
        data: Vec::new(),
        operation: Operation::Call,
        nonce: U256::from(4),
    }
}

/// The guardian's real pairing book holding `pin` under the pairing `record`.
fn pairing_book(record: &PairedRecord, pin: &GuardedVault) -> PairingBook {
    PairingBook::empty()
        .paired(
            record.clone(),
            PairKey::Guardian {
                key: pin.key,
                address: record.own,
            },
        )
        .unwrap()
        .provisional(&PairingId(record.transcript), pin.vault.into())
        .unwrap()
}

#[test]
fn a_release_is_signed_only_for_the_transaction_the_owner_asked_for() {
    let g = guardian();
    let main = wallet();
    let (main_record, guardian_record) = pair(&main, &g.session);
    let owner = main.signer_address(Signer::Derived { index: 1 }).unwrap();
    let guarded = pin(&g.session, owner, guardian_record.clone(), true);
    let book = pairing_book(&guardian_record, &guarded);
    assert_eq!(book.guarded_vault(VAULT), Some(guarded.clone()));

    let tx = withdrawal();
    let owner_key = entropy().wallet().private_key(1).unwrap();
    let owner_signature = sign_digest(&owner_key, &safe_tx_hash(&tx).0).unwrap();
    let main_signer = main
        .pairing_signer(PairSignerKey::Account { index: 1 })
        .unwrap();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs();
    let frame =
        release_request(&main_signer, &main_record, &tx, &owner_signature, now + 300).unwrap();
    let ticket = book.verify_release_request(&frame, now).unwrap();

    let request = g.session.guardian_release(&book, &ticket, None).unwrap();
    let signature: [u8; 65] = sign(&g, &book, &request).unwrap().try_into().unwrap();
    assert_eq!(
        recover(&safe_tx_hash(&tx).0, &signature),
        g.session.guardian_address(TREE).unwrap()
    );

    // A ticket from another pairing than the one that now holds the pin is refused.
    let moved = Book(vec![GuardedVault {
        pairing: PairedRecord {
            transcript: [9; 32],
            ..guardian_record
        },
        ..guarded.clone()
    }]);
    assert_eq!(
        g.session.guardian_release(&moved, &ticket, None).err(),
        Some(GuardianError::Mismatch)
    );
    let inactive = Book(vec![GuardedVault {
        active: false,
        ..guarded
    }]);
    assert_eq!(
        g.session.guardian_release(&inactive, &ticket, None).err(),
        Some(GuardianError::NotPaired)
    );
}

#[test]
fn the_real_book_lends_an_inactive_pin_to_a_sweep_only() {
    let g = guardian();
    let main = wallet();
    let (_, record) = pair(&main, &g.session);
    let owner = main.signer_address(Signer::Derived { index: 1 }).unwrap();
    let guarded = pin(&g.session, owner, record.clone(), true);
    let book = pairing_book(&record, &guarded).forget(VAULT).unwrap();
    assert_eq!(
        book.guarded_vault(VAULT),
        Some(GuardedVault {
            active: false,
            ..guarded
        })
    );
    assert!(book.needs_guardian_words());
    let reads = DelayReads {
        tx_nonce: U256::from(1).to_be_bytes::<32>().to_vec(),
        queue_nonce: U256::from(3).to_be_bytes::<32>().to_vec(),
    };
    assert_eq!(
        g.session
            .guardian_cancel(&book, VAULT, U256::from(2), &reads, FEE)
            .err(),
        Some(GuardianError::NotPaired)
    );
    assert!(
        g.session
            .guardian_sweep(&book, VAULT, 1, U256::from(10).pow(U256::from(18)), FEE)
            .is_ok()
    );
}

/// A book that answers every lookup with the same pin, whatever vault was asked for.
struct Liar(GuardedVault);

impl GuardingBook for Liar {
    fn needs_guardian_words(&self) -> bool {
        true
    }
}

impl GuardedVaults for Liar {
    fn guarded_vault(&self, _: VaultKey) -> Option<GuardedVault> {
        Some(self.0.clone())
    }
}

#[test]
fn a_pin_for_another_vault_is_never_used() {
    let g = guardian();
    let honest = book(&g, true);
    let reads = DelayReads {
        tx_nonce: U256::from(1).to_be_bytes::<32>().to_vec(),
        queue_nonce: U256::from(3).to_be_bytes::<32>().to_vec(),
    };
    for (chain_id, safe) in [(CHAIN, Address::new([0x0b; 20])), (1, SAFE)] {
        let mut pin = honest.0[0].clone();
        pin.vault.chain_id = chain_id;
        pin.vault.safe = safe;
        let liar = Liar(pin);
        assert_eq!(
            g.session
                .guardian_cancel(&liar, VAULT, U256::from(2), &reads, FEE)
                .err(),
            Some(GuardianError::NotPaired)
        );
        assert_eq!(
            g.session
                .guardian_sweep(&liar, VAULT, 1, U256::from(10).pow(U256::from(18)), FEE)
                .err(),
            Some(GuardianError::NotPaired)
        );
    }
}

/// The policy gate's verdict for a sheet that needs the password itself, not presence.
struct PasswordGate;

impl ConfirmGate for PasswordGate {
    type Denied = ();

    fn confirm_digest(&self, request: &SignRequest, signer: Address) -> Result<[u8; 32], ()> {
        Gate.confirm_digest(request, signer)
    }

    fn requires_password(&self, _: &SignRequest, _: Address) -> bool {
        true
    }
}

#[test]
fn a_sheet_that_needs_the_password_takes_nothing_else() {
    let g = guardian();
    let book = book(&g, true);
    let request = g
        .session
        .guardian_cancel(&book, VAULT, U256::from(5), &reads(3, 6), FEE)
        .unwrap();
    let confirmed = Gate
        .confirm_digest(request.sign_request(), request.from())
        .unwrap();
    let presence = Confirmation::Presence {
        signature: vec![0x30; 70],
    };
    assert_eq!(
        g.session
            .guardian_sign(
                &book,
                &request,
                &PasswordGate,
                &confirmed,
                &presence,
                &g.hardware
            )
            .err(),
        Some(SignFailure::ConfirmationInvalid)
    );
    assert!(
        g.session
            .guardian_sign(
                &book,
                &request,
                &PasswordGate,
                &confirmed,
                &password(),
                &g.hardware
            )
            .is_ok()
    );
}

#[test]
fn a_pin_whose_guardian_changed_since_the_sheet_is_refused() {
    let g = guardian();
    let honest = book(&g, true);
    let request = g
        .session
        .guardian_cancel(&honest, VAULT, U256::from(5), &reads(3, 6), FEE)
        .unwrap();
    let mut pin = honest.0[0].clone();
    pin.vault.guardian = Address::new([0x77; 20]);
    assert_eq!(
        sign(&g, &Book(vec![pin]), &request).err(),
        Some(SignFailure::NotPaired)
    );
}

#[test]
fn the_real_book_finds_the_pin_of_the_vault_asked_for() {
    let g = guardian();
    let main = wallet();
    let (_, record) = pair(&main, &g.session);
    let owner = main.signer_address(Signer::Derived { index: 1 }).unwrap();
    let first = pin(&g.session, owner, record.clone(), true);
    let mut second = first.clone();
    second.vault.safe = Address::new([0x0b; 20]);
    let book = pairing_book(&record, &first)
        .provisional(&PairingId(record.transcript), second.vault.into())
        .unwrap();
    assert!(book.needs_guardian_words());
    let book = book.forget(VAULT).unwrap();
    assert!(book.needs_guardian_words());
    assert_eq!(
        book.guarded_vault(VAULT),
        Some(GuardedVault {
            active: false,
            ..first
        })
    );
}

#[test]
fn a_sweep_reaches_account_zero_only_while_it_is_not_reserved() {
    let mut g = guardian();
    let book = book(&g, true);
    let balance = U256::from(10).pow(U256::from(18));
    assert!(
        g.session
            .guardian_sweep(&book, VAULT, 0, balance, FEE)
            .is_ok()
    );
    let account_zero = g
        .session
        .signer_address(Signer::Derived { index: 0 })
        .unwrap();
    g.session.recover_guardian_key(account_zero).unwrap();
    assert_eq!(
        g.session
            .guardian_sweep(&book, VAULT, 0, balance, FEE)
            .err(),
        Some(GuardianError::Key(vigil_core::keys::KeyError::NotAvailable))
    );
    assert!(
        g.session
            .guardian_sweep(&book, VAULT, 1, balance, FEE)
            .is_ok()
    );
}

fn guardian_addresses(session: &Session) -> Vec<Address> {
    let mut all: Vec<Address> = (0..64)
        .map(|index| {
            session
                .guardian_address(GuardianKey::Tree { index })
                .unwrap()
        })
        .collect();
    if session.reserves_account_zero() {
        all.push(session.guardian_address(GuardianKey::Legacy).unwrap());
    }
    all
}

fn personal_hash(message: &[u8]) -> [u8; 32] {
    let mut data = format!("\x19Ethereum Signed Message:\n{}", message.len()).into_bytes();
    data.extend_from_slice(message);
    keccak256(data).0
}

struct Permissive(Vec<VaultRef>);

impl ConfirmGate for Permissive {
    type Denied = ();

    fn confirm_digest(&self, request: &SignRequest, signer: Address) -> Result<[u8; 32], ()> {
        Gate.confirm_digest(request, signer)
    }

    fn vaults(&self) -> &[VaultRef] {
        &self.0
    }
}

/// Both kinds of persona, opened once: the key derivation is too slow to repeat per case.
fn personas() -> &'static [(Guardian, Vec<Address>); 2] {
    static PERSONAS: OnceLock<[(Guardian, Vec<Address>); 2]> = OnceLock::new();
    PERSONAS.get_or_init(|| {
        let normal = guardian();
        let mut reserved = guardian();
        let account_zero = reserved
            .session
            .signer_address(Signer::Derived { index: 0 })
            .unwrap();
        reserved.session.recover_guardian_key(account_zero).unwrap();
        let forbidden = |g: &Guardian| guardian_addresses(&g.session);
        let (normal_forbidden, reserved_forbidden) = (forbidden(&normal), forbidden(&reserved));
        [(normal, normal_forbidden), (reserved, reserved_forbidden)]
    })
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 64, ..ProptestConfig::default() })]

    /// Whatever signer index, message or Safe transaction the generic path is handed, a
    /// signature it releases never recovers to a guardian key or the reserved account.
    #[test]
    fn the_generic_path_never_signs_with_a_guardian_key(
        index in prop_oneof![Just(0u32), 0u32..70, any::<u32>()],
        message in proptest::collection::vec(any::<u8>(), 0..64),
        safe_byte in any::<u8>(),
        reserved in any::<bool>(),
    ) {
        let (g, forbidden) = &personas()[usize::from(reserved)];
        let gate = Permissive(Vec::new());
        let signer = Signer::Derived { index };
        let tx = SafeTx { safe: Address::new([safe_byte; 20]), ..withdrawal() };
        let cases = [
            (
                SignRequest::PersonalMessage { signer, chain_id: CHAIN, message: message.clone() },
                personal_hash(&message),
            ),
            (
                SignRequest::SafeTx { signer, tx: tx.clone(), ticket: None },
                safe_tx_hash(&tx).0,
            ),
        ];
        for (request, hash) in cases {
            let from = g.session.signer_address(request.signer()).unwrap_or(Address::ZERO);
            let confirmed = gate.confirm_digest(&request, from).unwrap();
            if let Ok(signature) =
                g.session.sign(&request, &gate, &confirmed, &password(), &g.hardware)
            {
                let signature: [u8; 65] = signature.try_into().unwrap();
                prop_assert!(!forbidden.contains(&recover(&hash, &signature)));
            }
        }
    }
}

/// The guardian's book right after pairing, before any plan arrived.
fn waiting_book(record: &PairedRecord) -> PairingBook {
    PairingBook::empty()
        .paired(
            record.clone(),
            PairKey::Guardian {
                key: TREE,
                address: record.own,
            },
        )
        .unwrap()
}

#[test]
fn a_pin_is_taken_only_while_the_session_still_derives_the_pairings_key() {
    let mut g = guardian();
    let main = wallet();
    let (_, record) = pair(&main, &g.session);
    let owner = main.signer_address(Signer::Derived { index: 1 }).unwrap();
    let vault = pin(&g.session, owner, record.clone(), true).vault.into();
    let id = PairingId(record.transcript);
    let book = waiting_book(&record);
    assert_eq!(
        g.session.book_provisional(&book, &id, vault),
        book.provisional(&id, vault)
    );
    assert!(g.session.book_provisional(&book, &id, vault).is_ok());

    // Words replaced after the key exchange, before the record reached the book.
    g.session
        .restore_guardian_entropy(
            &Entropy::from_bytes(&[5; 16]).unwrap(),
            &PairingBook::empty(),
        )
        .unwrap();
    assert_eq!(
        g.session.book_provisional(&book, &id, vault),
        Err(BookError::NoMatchingKey)
    );
    let moved = Frame::Signature {
        safe_tx_hash: [0; 32],
        signer: owner,
        signature: [0; 65],
    };
    let reads = VaultSnapshot { results: vec![] };
    assert_eq!(
        g.session.book_joined(&book, &id, &moved, &reads),
        Err(BookError::NoMatchingKey)
    );
}

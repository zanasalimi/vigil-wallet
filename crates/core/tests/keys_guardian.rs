#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "tests assert by panicking"
)]

//! Every persona holds guardian keys beside its wallet, and the generic signing path never
//! reaches them: it signs with wallet accounts and imports only, refuses the reserved legacy
//! account, calls to a paired canceller and Safe transactions of a vault another account owns.

mod keys_support;

use alloy_primitives::{Address, U256, hex, keccak256};
use alloy_rlp::{Encodable, Header};
use keys_support::*;
use sha2::{Digest, Sha256};
use vigil_core::derivation::Entropy;
use vigil_core::keys::{
    Confirmation, DEVICE_FLOOR, GuardianKey, GuardingBook, KeyError, RecoveredGuardian,
    SLOT_BLOB_LEN, Session, provision, unlock,
};
use vigil_core::pairing::{PairError, PairParams, Pairing, holds_own_key};
use vigil_core::policy::{SignRequest, Signer, VaultRef, VaultRole, signing_digest};
use vigil_core::signing::{ConfirmGate, PairSignerKey, SignFailure};
use vigil_core::vault::{Operation, SafeTx};
use zeroize::Zeroizing;

const CANCELLER: [u8; 20] = [0xca; 20];

/// The policy layer's stand-in, holding the vaults this install is paired for.
struct Gate(Vec<VaultRef>);

fn paired(guardian: Address) -> VaultRef {
    VaultRef {
        role: VaultRole::Owner,
        chain_id: 84_532,
        safe: Address::from([1; 20]),
        delay: Address::from([3; 20]),
        canceller: Address::from(CANCELLER),
        guardian,
        owner: Address::from([0x0a; 20]),
    }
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
    password: &'static [u8],
}

/// Both personas of one install. The hardware double derives the same way in every instance,
/// so each phone can carry its own.
fn personas() -> (Phone, Phone) {
    let hardware = TestHardware::android();
    let provisioned =
        provision(&entropy(), PASSWORD, &DEVICE_FLOOR, None, None, &hardware).unwrap();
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
    let decoy = unlock(
        SECOND_PASSWORD,
        &provisioned.slot_a,
        &sealed.slot,
        &hardware,
    )
    .unwrap();
    (
        Phone {
            hardware,
            session: real,
            password: PASSWORD,
        },
        Phone {
            hardware: TestHardware::android(),
            session: decoy,
            password: SECOND_PASSWORD,
        },
    )
}

fn open(decoy: bool) -> Phone {
    let (real, second) = personas();
    if decoy { second } else { real }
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
            password: Zeroizing::new(phone.password.to_vec()),
        },
        &phone.hardware,
    )
}

struct Guarding(bool);

impl GuardingBook for Guarding {
    fn needs_guardian_words(&self) -> bool {
        self.0
    }
}

fn hex32(text: &str) -> [u8; 32] {
    hex::decode(text).unwrap().try_into().unwrap()
}

/// The `test ... junk` case of the guardian key vectors.
fn junk_vector() -> serde_json::Value {
    let vectors: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/guardian-keys.json")).unwrap();
    vectors["cases"][1].clone()
}

fn wallet_address(phone: &Phone, index: u32) -> Address {
    phone
        .session
        .signer_address(Signer::Derived { index })
        .unwrap()
}

/// A session whose account 0 is the legacy guardian key, as on an install that was a guardian.
fn reserved() -> Phone {
    let mut phone = open(false);
    let account_zero = wallet_address(&phone, 0);
    let recovered = phone
        .session
        .recover_guardian_key(account_zero)
        .unwrap()
        .unwrap();
    assert_eq!(recovered.key, GuardianKey::Legacy);
    assert_eq!(recovered.resealed_slot.unwrap().len(), SLOT_BLOB_LEN);
    assert!(phone.session.reserves_account_zero());
    phone
}

#[test]
fn account_zero_is_reserved_only_for_the_guardian_it_signs_as() {
    let mut phone = open(false);
    let account_zero = wallet_address(&phone, 0);
    let tree = phone
        .session
        .guardian_address(GuardianKey::Tree { index: 0 })
        .unwrap();
    for other in [wallet_address(&phone, 1), tree, Address::from([0x77; 20])] {
        assert_eq!(
            phone.session.reserve_legacy_guardian(other).err(),
            Some(KeyError::NotAvailable)
        );
        assert!(!phone.session.reserves_account_zero());
    }
    let resealed = phone
        .session
        .reserve_legacy_guardian(account_zero)
        .unwrap()
        .unwrap();
    assert_eq!(resealed.len(), SLOT_BLOB_LEN);
    assert!(phone.session.reserves_account_zero());
    // Already reserved: nothing new to store.
    assert_eq!(
        phone.session.reserve_legacy_guardian(account_zero).unwrap(),
        None
    );
}

fn words_of(phone: &Phone) -> Entropy {
    let words = phone
        .session
        .reveal_guardian_words(PASSWORD, &phone.hardware)
        .unwrap();
    Entropy::from_mnemonic(&words).unwrap()
}

#[test]
fn every_persona_has_guardian_words_apart_from_its_wallet_words() {
    let phone = open(false);
    let words = phone
        .session
        .reveal_guardian_words(PASSWORD, &phone.hardware)
        .unwrap();
    assert_eq!(words.split(' ').count(), 12);
    assert_ne!(words.as_str(), TEST_JUNK);
    assert_eq!(
        phone
            .session
            .reveal_guardian_words(b"not the password", &phone.hardware)
            .err(),
        Some(KeyError::WrongPin)
    );
    let tree = phone
        .session
        .guardian_address(GuardianKey::Tree { index: 0 })
        .unwrap();
    assert_ne!(tree, wallet_address(&phone, 0));
    assert_eq!(
        phone.session.guardian_address(GuardianKey::Legacy).err(),
        Some(KeyError::NotAvailable)
    );
    assert_eq!(
        phone
            .session
            .guardian_address(GuardianKey::Tree { index: 64 })
            .err(),
        Some(KeyError::IndexOutOfRange)
    );
}

#[test]
fn the_second_persona_guardian_keys_come_from_the_first_ones_words() {
    let (real, decoy) = personas();
    let real_words = words_of(&real);

    // Another install restored from the same guardian words, then given a second password,
    // derives the same second-persona guardian keys.
    let hardware = TestHardware::android();
    let other = provision(
        &Entropy::from_bytes(&[0x42; 16]).unwrap(),
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let mut session = unlock(PASSWORD, &other.slot_a, &other.slot_b, &hardware).unwrap();
    let slot_a = session
        .restore_guardian_entropy(&real_words, &Guarding(false))
        .unwrap();
    for index in [0, 63] {
        let key = GuardianKey::Tree { index };
        assert_eq!(
            session.guardian_address(key).unwrap(),
            real.session.guardian_address(key).unwrap()
        );
    }
    let sealed = session
        .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &hardware)
        .unwrap();
    let other_decoy = unlock(SECOND_PASSWORD, &slot_a, &sealed.slot, &hardware).unwrap();
    let key = GuardianKey::Tree { index: 7 };
    assert_eq!(
        other_decoy.guardian_address(key).unwrap(),
        decoy.session.guardian_address(key).unwrap()
    );
    assert_ne!(
        decoy.session.guardian_address(key).unwrap(),
        real.session.guardian_address(key).unwrap()
    );
}

#[test]
fn restoring_guardian_words_needs_twelve_words_and_no_pairing_on_them() {
    let mut phone = open(false);
    let vector = junk_vector();
    let words = Entropy::from_mnemonic(vector["words"].as_str().unwrap()).unwrap();
    assert_eq!(
        phone
            .session
            .restore_guardian_entropy(&words, &Guarding(true))
            .err(),
        Some(KeyError::GuardingActive)
    );
    assert_eq!(
        phone
            .session
            .restore_guardian_entropy(&Entropy::from_bytes(&[1; 32]).unwrap(), &Guarding(false))
            .err(),
        Some(KeyError::InvalidWordCount)
    );
    let blob = phone
        .session
        .restore_guardian_entropy(&words, &Guarding(false))
        .unwrap();
    let reopened = unlock(
        PASSWORD,
        &blob,
        &provisioned(&phone.hardware).slot_b,
        &phone.hardware,
    )
    .unwrap();
    let expected =
        vigil_core::signing::address_of(&hex32(vector["keys"]["0"].as_str().unwrap())).unwrap();
    assert_eq!(
        reopened
            .guardian_address(GuardianKey::Tree { index: 0 })
            .unwrap(),
        expected
    );
}

#[test]
fn the_three_word_check_compares_every_answer() {
    let phone = open(false);
    let packed = words_of(&phone).word_indices();
    let word = |position: u8| {
        let at = usize::from(position) * 2;
        u16::from_be_bytes([packed[at], packed[at + 1]])
    };
    let right = [(2, word(2)), (7, word(7)), (11, word(11))];
    assert_eq!(phone.session.check_guardian_words(&right), Ok(true));
    let one_wrong = [(2, word(2)), (7, (word(7) + 1) % 2048), (11, word(11))];
    assert_eq!(phone.session.check_guardian_words(&one_wrong), Ok(false));
    for bad in [
        &[(2, word(2)), (2, word(2)), (11, word(11))][..],
        &[(2, word(2)), (7, word(7)), (12, 0)],
        &[(2, word(2)), (7, word(7))],
        &[(0, word(0)), (1, word(1)), (2, word(2)), (3, word(3))],
    ] {
        assert_eq!(
            phone.session.check_guardian_words(bad),
            Err(KeyError::IndexOutOfRange)
        );
    }
}

#[test]
fn an_own_wallet_account_or_guardian_key_cannot_be_imported() {
    let mut phone = open(false);
    let wallet = entropy().wallet();
    for index in [0, 1, 63] {
        assert_eq!(
            phone
                .session
                .import_key(&*wallet.private_key(index).unwrap())
                .err(),
            Some(KeyError::OwnKey)
        );
    }
    let vector = junk_vector();
    let words = Entropy::from_mnemonic(vector["words"].as_str().unwrap()).unwrap();
    phone
        .session
        .restore_guardian_entropy(&words, &Guarding(false))
        .unwrap();
    for index in ["0", "1", "63"] {
        let key = hex32(vector["keys"][index].as_str().unwrap());
        assert_eq!(
            phone.session.import_key(&key).err(),
            Some(KeyError::OwnKey),
            "k_{index}"
        );
    }
    // Account 64 is beyond the accounts the app offers, so it is an ordinary key.
    assert!(
        phone
            .session
            .import_key(&*wallet.private_key(64).unwrap())
            .is_ok()
    );
}

#[test]
fn a_reserved_account_zero_is_refused_on_the_generic_path() {
    let phone = reserved();
    let gate = Gate(Vec::new());
    let message = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 0 },
        chain_id: 84_532,
        message: b"hello".to_vec(),
    };
    assert_eq!(
        try_sign_with(&phone, &message, &gate).err(),
        Some(SignFailure::AccountReserved)
    );
    assert_eq!(
        try_sign_with(&phone, &request(transaction(Some([9; 20]), 1, &[])), &gate).err(),
        Some(SignFailure::AccountReserved)
    );
    let from_one = SignRequest::PersonalMessage {
        signer: Signer::Derived { index: 1 },
        chain_id: 84_532,
        message: b"hello".to_vec(),
    };
    assert!(try_sign_with(&phone, &from_one, &gate).is_ok());
    assert_eq!(
        phone.session.guardian_address(GuardianKey::Legacy).unwrap(),
        wallet_address(&phone, 0)
    );
    let normal = open(false);
    assert!(try_sign_with(&normal, &message, &gate).is_ok());
}

#[test]
fn the_generic_path_never_calls_a_paired_canceller() {
    for phone in [open(false), open(true), reserved()] {
        let gate = Gate(vec![paired(Address::from([0x77; 20]))]);
        let from_one = |tx| SignRequest::Transaction {
            signer: Signer::Derived { index: 1 },
            chain_id: 84_532,
            tx,
        };
        for tx in [
            transaction(Some(CANCELLER), 0, &cancel_data(4)),
            transaction(Some(CANCELLER), 1, &cancel_data(4)),
            transaction(Some(CANCELLER), 0, &[0xde, 0xad]),
        ] {
            assert_eq!(
                try_sign_with(&phone, &from_one(tx), &gate).err(),
                Some(SignFailure::NotPaired)
            );
        }
        // The same call on another chain is to no paired canceller.
        let elsewhere = SignRequest::Transaction {
            signer: Signer::Derived { index: 1 },
            chain_id: 1,
            tx: transaction_on(1, Some(CANCELLER), 0, &cancel_data(4)),
        };
        assert!(try_sign_with(&phone, &elsewhere, &gate).is_ok());
        // A call to any other contract on the same chain is not refused for it.
        let other_contract = from_one(transaction(Some([0x55; 20]), 0, &cancel_data(4)));
        assert!(try_sign_with(&phone, &other_contract, &gate).is_ok());
    }
}

#[test]
fn a_paired_vault_safe_transaction_is_signed_only_by_its_owner_account() {
    let phone = open(false);
    let owner = wallet_address(&phone, 2);
    let mut vault = paired(Address::from([0x77; 20]));
    vault.owner = owner;
    let gate = Gate(vec![vault]);
    assert!(
        try_sign_with(
            &phone,
            &safe_request_for(Signer::Derived { index: 2 }),
            &gate
        )
        .is_ok()
    );
    assert_eq!(
        try_sign_with(
            &phone,
            &safe_request_for(Signer::Derived { index: 1 }),
            &gate
        )
        .err(),
        Some(SignFailure::NotVaultOwner)
    );
    // A vault this account guards is never its own to sign for, even when the pin names it as
    // the owner.
    let guarded = VaultRef {
        role: VaultRole::Guardian,
        ..vault
    };
    for gate in [Gate(vec![guarded]), Gate(vec![guarded, vault])] {
        let expected = if gate.0.len() == 1 {
            Some(SignFailure::NotVaultOwner)
        } else {
            None
        };
        assert_eq!(
            try_sign_with(
                &phone,
                &safe_request_for(Signer::Derived { index: 2 }),
                &gate
            )
            .err(),
            expected
        );
    }
    // A Safe this phone holds no pin for is left to the policy layer.
    assert!(try_sign_with(&phone, &safe_request(), &Gate(Vec::new())).is_ok());
    let mut other_safe = paired(Address::from([0x77; 20]));
    other_safe.safe = Address::from([0x0b; 20]);
    let mut other_chain = paired(Address::from([0x77; 20]));
    other_chain.chain_id = 1;
    for pin in [other_safe, other_chain] {
        assert!(
            try_sign_with(
                &phone,
                &safe_request_for(Signer::Derived { index: 1 }),
                &Gate(vec![pin])
            )
            .is_ok()
        );
    }
}

#[test]
fn pairing_signs_with_a_guardian_key_or_an_unreserved_account() {
    let phone = reserved();
    let signer = |key| phone.session.pairing_signer(key);
    assert_eq!(
        signer(PairSignerKey::Account { index: 0 }).err(),
        Some(PairError::NotAvailable)
    );
    assert_eq!(
        signer(PairSignerKey::Account { index: 1 })
            .unwrap()
            .address()
            .unwrap(),
        wallet_address(&phone, 1)
    );
    let tree = GuardianKey::Tree { index: 3 };
    assert_eq!(
        signer(PairSignerKey::Guardian(tree))
            .unwrap()
            .address()
            .unwrap(),
        phone.session.guardian_address(tree).unwrap()
    );
    assert_eq!(
        signer(PairSignerKey::Guardian(GuardianKey::Legacy))
            .unwrap()
            .address()
            .unwrap(),
        wallet_address(&phone, 0)
    );
    assert_eq!(
        signer(PairSignerKey::Guardian(GuardianKey::Tree { index: 64 })).err(),
        Some(PairError::NotAvailable)
    );
    let normal = open(false);
    assert_eq!(
        normal
            .session
            .pairing_signer(PairSignerKey::Guardian(GuardianKey::Legacy))
            .err(),
        Some(PairError::NotAvailable)
    );
}

#[test]
fn a_guardian_key_pairs_with_another_persons_wallet() {
    let wallet = open(false);
    let hardware = TestHardware::android();
    let other = provision(
        &Entropy::from_bytes(&[0x42; 16]).unwrap(),
        PASSWORD,
        &DEVICE_FLOOR,
        None,
        None,
        &hardware,
    )
    .unwrap();
    let guardian = unlock(PASSWORD, &other.slot_a, &other.slot_b, &hardware).unwrap();
    let key = GuardianKey::Tree { index: 0 };
    let main_signer = wallet
        .session
        .pairing_signer(PairSignerKey::Account { index: 1 })
        .unwrap();
    let guardian_signer = guardian
        .pairing_signer(PairSignerKey::Guardian(key))
        .unwrap();
    let params = PairParams {
        chain_id: 84_532,
        cooldown_secs: 172_800,
        expiration_secs: 604_800,
    };
    let mut main = Pairing::begin_main(&main_signer, "Main", "", params, 100).unwrap();
    let mut other = Pairing::begin_guardian(&guardian_signer, "Guard", 100).unwrap();
    other
        .accept(main.frame(&main_signer, 100).unwrap(), 100)
        .unwrap();
    main.accept(other.frame(&guardian_signer, 100).unwrap(), 100)
        .unwrap();
    other
        .accept(main.frame(&main_signer, 100).unwrap(), 100)
        .unwrap();
    assert_eq!(main.code(100).unwrap(), other.code(100).unwrap());
    let record = main.confirm(true, 100).unwrap().unwrap();
    assert_eq!(record.own, wallet_address(&wallet, 1));
    assert_eq!(record.peer, guardian.guardian_address(key).unwrap());
}

#[test]
fn own_keys_cover_both_personas_of_both_sets_of_words() {
    let (mut real, decoy) = personas();
    real.session.import_key(&[0x22; 32]).unwrap();
    let own = real.session.own_keys().unwrap();
    assert_eq!(own.len(), 4 * 64 + 1);
    let imported = vigil_core::signing::address_of(&[0x22; 32]).unwrap();
    let decoy_own = decoy.session.own_keys().unwrap();
    for index in [0u8, 31, 63] {
        let tree = GuardianKey::Tree { index };
        for address in [
            wallet_address(&real, u32::from(index)),
            real.session.guardian_address(tree).unwrap(),
            wallet_address(&decoy, u32::from(index)),
            decoy.session.guardian_address(tree).unwrap(),
            imported,
        ] {
            assert!(holds_own_key(&own, address), "{address}");
        }
        // The second persona cannot see the first one's keys.
        assert!(!holds_own_key(
            &decoy_own,
            wallet_address(&real, u32::from(index))
        ));
        assert!(holds_own_key(
            &decoy_own,
            wallet_address(&decoy, u32::from(index))
        ));
    }
    assert!(!holds_own_key(&own, wallet_address(&real, 64)));
    assert!(!holds_own_key(&own, Address::from([0x77; 20])));
}

#[test]
fn a_recovered_vault_finds_its_guardian_key_among_all_of_them() {
    let mut phone = open(false);
    let tree = GuardianKey::Tree { index: 41 };
    let address = phone.session.guardian_address(tree).unwrap();
    assert_eq!(
        phone.session.recover_guardian_key(address).unwrap(),
        Some(RecoveredGuardian {
            key: tree,
            resealed_slot: None
        })
    );
    assert!(!phone.session.reserves_account_zero());
    assert_eq!(
        phone
            .session
            .recover_guardian_key(Address::from([0x77; 20]))
            .unwrap(),
        None
    );
    assert_eq!(
        phone
            .session
            .recover_guardian_key(wallet_address(&phone, 1))
            .unwrap(),
        None,
        "only account 0 can be the legacy key"
    );
    let reserved = reserved();
    let again = reserved
        .session
        .guardian_address(GuardianKey::Legacy)
        .unwrap();
    let mut session = reserved.session;
    assert_eq!(
        session.recover_guardian_key(again).unwrap(),
        Some(RecoveredGuardian {
            key: GuardianKey::Legacy,
            resealed_slot: None
        }),
        "a slot that already reserves account 0 is not resealed"
    );
}

#[test]
fn the_reserved_account_survives_a_reseal() {
    let hardware = TestHardware::android();
    let provisioned = provisioned(&hardware);
    let mut session = unlock(
        PASSWORD,
        &provisioned.slot_a,
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    let account_zero = session
        .signer_address(Signer::Derived { index: 0 })
        .unwrap();
    let recovered = session.recover_guardian_key(account_zero).unwrap().unwrap();
    let reopened = unlock(
        PASSWORD,
        &recovered.resealed_slot.unwrap(),
        &provisioned.slot_b,
        &hardware,
    )
    .unwrap();
    assert!(reopened.reserves_account_zero());
    let sealed = reopened
        .seal_other(Some(PASSWORD), SECOND_PASSWORD, None, &hardware)
        .unwrap();
    let decoy = unlock(
        SECOND_PASSWORD,
        &provisioned.slot_a,
        &sealed.slot,
        &hardware,
    )
    .unwrap();
    assert!(
        decoy.reserves_account_zero(),
        "the second persona looks the same as the first"
    );
}

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! Handing a Safe transaction to the other phone and getting its signature back: what each
//! side checks, and that nothing a relay changes on the way survives those checks.

mod pairing_support;

use alloy_primitives::{Address, B256, U256, address};
use pairing_support::*;
use vigil_core::pairing::{
    Frame, PairError, PairRole, PairSigner, PairedRecord, release_reply, release_request,
    verify_release_reply, verify_release_request,
};
use vigil_core::policy::{VaultRef, VaultRole};
use vigil_core::vault::{Operation, SafeSignature, SafeTx, safe_exec_call, safe_tx_hash};

const SAFE: Address = address!("29fcB43b46531BcA003ddC8FCB67FFE91900C762");
const OTHER_SAFE: Address = address!("00000000000000000000000000000000000000a1");
const RECIPIENT: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");

type Edit = fn(&mut SafeTx);

struct Setup {
    pair: Phones,
    main: PairedRecord,
    guardian: PairedRecord,
}

fn paired(main_seed: u8, guardian_seed: u8) -> Setup {
    let mut pair = phones(main_seed, guardian_seed);
    run(&mut pair, untouched).unwrap();
    let (main, guardian) = confirm_both(&mut pair);
    Setup {
        pair,
        main,
        guardian,
    }
}

fn withdrawal() -> SafeTx {
    SafeTx {
        chain_id: PARAMS.chain_id,
        safe: SAFE,
        to: RECIPIENT,
        value: U256::from(10).pow(U256::from(18)),
        data: vec![],
        operation: Operation::Call,
        nonce: U256::from(3),
    }
}

fn vault_of(setup: &Setup, safe: Address) -> VaultRef {
    VaultRef {
        role: VaultRole::Guardian,
        chain_id: PARAMS.chain_id,
        safe,
        delay: Address::repeat_byte(0xd1),
        canceller: Address::repeat_byte(0xc1),
        guardian: setup.guardian.own,
        owner: setup.guardian.peer,
    }
}

fn sign(key: &Key, tx: &SafeTx) -> [u8; 65] {
    key.sign(&safe_tx_hash(tx).0).unwrap()
}

fn request_for(setup: &Setup, tx: &SafeTx) -> Frame {
    let owner = sign(&setup.pair.main_key, tx);
    release_request(&setup.pair.main_key, &setup.main, tx, &owner, NOW + 240).unwrap()
}

fn changed(frame: &Frame, edit: impl FnOnce(&mut SafeTx)) -> Frame {
    let Frame::SafeTxRequest {
        tx,
        origin,
        expires_at,
        owner_signature,
        signature,
    } = frame.clone()
    else {
        panic!("not a request");
    };
    let mut tx = tx;
    edit(&mut tx);
    Frame::SafeTxRequest {
        tx,
        origin,
        expires_at,
        owner_signature,
        signature,
    }
}

#[test]
fn both_phones_end_with_the_same_hash_and_the_chain_would_accept_the_signatures() {
    let setup = paired(1, 2);
    let tx = withdrawal();
    let request = over_the_wire(&request_for(&setup, &tx));
    let vaults = [vault_of(&setup, SAFE)];
    let seen = verify_release_request(&setup.guardian, &request, &vaults, NOW).unwrap();
    assert_eq!(seen.tx, tx);
    assert_eq!(seen.safe_tx_hash, safe_tx_hash(&tx).0);

    let guardian_signature = sign(&setup.pair.guardian_key, &seen.tx);
    let reply =
        over_the_wire(&release_reply(&setup.guardian, &seen.tx, &guardian_signature).unwrap());
    let theirs = verify_release_reply(&setup.main, &tx, &reply).unwrap();
    assert_eq!(theirs.signer, setup.main.peer);

    let ours = SafeSignature {
        signer: setup.main.own,
        signature: sign(&setup.pair.main_key, &tx),
    };
    let call = safe_exec_call(&tx, &[setup.main.own, setup.main.peer], 2, &[theirs, ours]).unwrap();
    assert_eq!(call.to, SAFE);
}

#[test]
fn the_main_phone_refuses_to_send_what_could_not_execute() {
    let setup = paired(1, 2);
    let tx = withdrawal();
    let good = sign(&setup.pair.main_key, &tx);
    let send = |record: &PairedRecord, tx: &SafeTx, owner: &[u8; 65]| {
        release_request(&setup.pair.main_key, record, tx, owner, NOW + 240)
    };
    // A signature over another transaction, or by another key, is not this phone's.
    let mut elsewhere = withdrawal();
    elsewhere.nonce = U256::from(4);
    assert_eq!(
        send(&setup.main, &tx, &sign(&setup.pair.main_key, &elsewhere)),
        Err(PairError::BadSignature)
    );
    assert_eq!(
        send(&setup.main, &tx, &sign(&setup.pair.guardian_key, &tx)),
        Err(PairError::BadSignature)
    );
    // The pairing is for one network.
    let mut other_chain = withdrawal();
    other_chain.chain_id = 1;
    assert_eq!(
        send(
            &setup.main,
            &other_chain,
            &sign(&setup.pair.main_key, &other_chain)
        ),
        Err(PairError::BadParams)
    );
    // A guardian never starts a request, and a key that is not the record's account cannot.
    assert_eq!(
        send(&setup.guardian, &tx, &good),
        Err(PairError::NotAvailable)
    );
    assert_eq!(
        release_request(&setup.pair.guardian_key, &setup.main, &tx, &good, NOW + 240),
        Err(PairError::NotAvailable)
    );
}

#[test]
fn the_guardian_refuses_a_request_with_any_field_changed_on_the_way() {
    let setup = paired(1, 2);
    let request = request_for(&setup, &withdrawal());
    let vaults = [vault_of(&setup, SAFE)];
    let edits: [(&str, Edit); 7] = [
        ("recipient", |tx| tx.to = Address::repeat_byte(0xee)),
        ("value", |tx| tx.value += U256::from(1)),
        ("data", |tx| tx.data = vec![1]),
        ("operation", |tx| tx.operation = Operation::DelegateCall),
        ("nonce", |tx| tx.nonce = U256::from(2)),
        ("chain", |tx| tx.chain_id = 1),
        ("safe", |tx| tx.safe = OTHER_SAFE),
    ];
    for (name, edit) in edits {
        let tampered = over_the_wire(&changed(&request, edit));
        assert_eq!(
            verify_release_request(&setup.guardian, &tampered, &vaults, NOW),
            Err(PairError::BadSignature),
            "{name}"
        );
    }
}

#[test]
fn a_relay_cannot_extend_swap_or_re_sign_a_request() {
    let setup = paired(1, 2);
    let request = request_for(&setup, &withdrawal());
    let vaults = [vault_of(&setup, SAFE)];
    let Frame::SafeTxRequest {
        tx,
        origin,
        expires_at,
        owner_signature,
        signature,
    } = request.clone()
    else {
        panic!("not a request");
    };
    let with = |expires_at, owner_signature, signature| Frame::SafeTxRequest {
        tx: tx.clone(),
        origin,
        expires_at,
        owner_signature,
        signature,
    };
    // A longer life.
    assert_eq!(
        verify_release_request(
            &setup.guardian,
            &with(expires_at + 1, owner_signature, signature),
            &vaults,
            NOW
        ),
        Err(PairError::BadSignature)
    );
    // The owner's signature replaced by the relay's own, even with the pairing signature kept.
    let relay = Key::new(9);
    assert_eq!(
        verify_release_request(
            &setup.guardian,
            &with(expires_at, sign(&relay, &tx), signature),
            &vaults,
            NOW
        ),
        Err(PairError::BadSignature)
    );
    // The pairing signature replaced by one the relay can make.
    assert_eq!(
        verify_release_request(
            &setup.guardian,
            &with(expires_at, owner_signature, relay.sign(&[0; 32]).unwrap()),
            &vaults,
            NOW
        ),
        Err(PairError::BadSignature)
    );
    // A request claiming to come from the guardian.
    let from_guardian = Frame::SafeTxRequest {
        tx: tx.clone(),
        origin: PairRole::Guardian,
        expires_at,
        owner_signature,
        signature,
    };
    assert_eq!(
        verify_release_request(&setup.guardian, &from_guardian, &vaults, NOW),
        Err(PairError::BadFrame)
    );
}

#[test]
fn an_old_request_is_refused_whether_replayed_late_or_into_another_pairing() {
    let setup = paired(1, 2);
    let request = over_the_wire(&request_for(&setup, &withdrawal()));
    let vaults = [vault_of(&setup, SAFE)];
    // Past its expiry, and when its expiry lies further ahead than the window allows.
    assert_eq!(
        verify_release_request(&setup.guardian, &request, &vaults, NOW + 240),
        Err(PairError::Expired)
    );
    assert_eq!(
        verify_release_request(&setup.guardian, &request, &vaults, NOW - 100),
        Err(PairError::Expired)
    );
    // The same two phones pairing again have a new transcript: the old request does not verify.
    let again = paired(1, 2);
    assert_ne!(again.guardian.transcript, setup.guardian.transcript);
    assert_eq!(
        verify_release_request(&again.guardian, &request, &[vault_of(&again, SAFE)], NOW),
        Err(PairError::BadSignature)
    );
}

#[test]
fn the_guardian_signs_only_for_a_vault_that_names_it() {
    let setup = paired(1, 2);
    let request = over_the_wire(&request_for(&setup, &withdrawal()));
    let stranger = Address::repeat_byte(0x55);
    // The vault the request names is not one of this phone's.
    assert_eq!(
        verify_release_request(
            &setup.guardian,
            &request,
            &[vault_of(&setup, OTHER_SAFE)],
            NOW
        ),
        Err(PairError::BadParams)
    );
    assert_eq!(
        verify_release_request(&setup.guardian, &request, &[], NOW),
        Err(PairError::BadParams)
    );
    // The vault is pinned but records another guardian.
    let mut named_another = vault_of(&setup, SAFE);
    named_another.guardian = stranger;
    assert_eq!(
        verify_release_request(&setup.guardian, &request, &[named_another], NOW),
        Err(PairError::BadParams)
    );
    // Or the same Safe address on another network.
    let mut elsewhere = vault_of(&setup, SAFE);
    elsewhere.chain_id = 1;
    assert_eq!(
        verify_release_request(&setup.guardian, &request, &[elsewhere], NOW),
        Err(PairError::BadParams)
    );
}

#[test]
fn the_guardian_refuses_a_vault_whose_owner_is_not_the_phone_it_is_paired_with() {
    // A guardian talked into a second pairing must not co-sign for the vault of the first one:
    // the owner recorded with the vault has to be the phone that signed this request.
    let setup = paired(1, 2);
    let request = over_the_wire(&request_for(&setup, &withdrawal()));
    let mut another_owner = vault_of(&setup, SAFE);
    another_owner.owner = Address::repeat_byte(0x66);
    assert_eq!(
        verify_release_request(&setup.guardian, &request, &[another_owner], NOW),
        Err(PairError::BadParams)
    );
    assert!(
        verify_release_request(&setup.guardian, &request, &[vault_of(&setup, SAFE)], NOW).is_ok()
    );
}

#[test]
fn only_a_guardian_reads_requests_and_only_a_main_phone_reads_answers() {
    let setup = paired(1, 2);
    let tx = withdrawal();
    let request = request_for(&setup, &tx);
    let vaults = [vault_of(&setup, SAFE)];
    assert_eq!(
        verify_release_request(&setup.main, &request, &vaults, NOW),
        Err(PairError::NotAvailable)
    );
    let answer = release_reply(&setup.guardian, &tx, &sign(&setup.pair.guardian_key, &tx)).unwrap();
    assert_eq!(
        verify_release_reply(&setup.guardian, &tx, &answer),
        Err(PairError::NotAvailable)
    );
    assert_eq!(
        verify_release_request(&setup.guardian, &answer, &vaults, NOW),
        Err(PairError::BadFrame)
    );
    assert_eq!(
        verify_release_reply(&setup.main, &tx, &request),
        Err(PairError::BadFrame)
    );
}

#[test]
fn the_guardian_will_not_answer_with_a_signature_that_is_not_its_own_for_this_transaction() {
    let setup = paired(1, 2);
    let tx = withdrawal();
    let mut other = withdrawal();
    other.value = U256::ZERO;
    assert_eq!(
        release_reply(
            &setup.guardian,
            &tx,
            &sign(&setup.pair.guardian_key, &other)
        ),
        Err(PairError::BadSignature)
    );
    assert_eq!(
        release_reply(&setup.guardian, &tx, &sign(&setup.pair.main_key, &tx)),
        Err(PairError::BadSignature)
    );
    assert_eq!(
        release_reply(&setup.main, &tx, &sign(&setup.pair.guardian_key, &tx)),
        Err(PairError::NotAvailable)
    );
}

#[test]
fn the_main_phone_refuses_an_answer_for_another_hash_signer_or_pairing() {
    let setup = paired(1, 2);
    let tx = withdrawal();
    let genuine = sign(&setup.pair.guardian_key, &tx);
    let answer = |hash: [u8; 32], signer: Address, signature: [u8; 65]| Frame::Signature {
        safe_tx_hash: hash,
        signer,
        signature,
    };
    let hash = safe_tx_hash(&tx).0;
    let guardian = setup.main.peer;
    assert!(verify_release_reply(&setup.main, &tx, &answer(hash, guardian, genuine)).is_ok());

    // A signature the guardian made for an earlier transaction, with the claimed hash edited
    // to look current.
    let mut earlier = withdrawal();
    earlier.nonce = U256::from(2);
    let old = sign(&setup.pair.guardian_key, &earlier);
    assert_eq!(
        verify_release_reply(&setup.main, &tx, &answer(hash, guardian, old)),
        Err(PairError::BadSignature)
    );
    assert_eq!(
        verify_release_reply(
            &setup.main,
            &tx,
            &answer(safe_tx_hash(&earlier).0, guardian, old)
        ),
        Err(PairError::BadSignature)
    );
    // The main phone's own signature presented as the guardian's, or under the owner's name.
    let own = sign(&setup.pair.main_key, &tx);
    assert_eq!(
        verify_release_reply(&setup.main, &tx, &answer(hash, guardian, own)),
        Err(PairError::BadSignature)
    );
    assert_eq!(
        verify_release_reply(&setup.main, &tx, &answer(hash, setup.main.own, own)),
        Err(PairError::BadSignature)
    );
    // A bystander who signs the right hash.
    let bystander = Key::new(8);
    let bystander_signer = {
        let mut pair = phones(1, 8);
        run(&mut pair, untouched).unwrap();
        confirm_both(&mut pair).0.peer
    };
    assert_eq!(
        verify_release_reply(
            &setup.main,
            &tx,
            &answer(hash, bystander_signer, sign(&bystander, &tx))
        ),
        Err(PairError::BadSignature)
    );
    // The right signature for a transaction this phone never sent.
    let sent: B256 = safe_tx_hash(&tx);
    assert_ne!(sent, safe_tx_hash(&earlier));
    assert_eq!(
        verify_release_reply(&setup.main, &earlier, &answer(hash, guardian, genuine)),
        Err(PairError::BadSignature)
    );
}

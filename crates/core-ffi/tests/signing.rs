#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! The signing flow as the native signer drives it: prepare the sheet, confirm its digest, sign.
//! Everything goes through the exported surface, so these tests are what Kotlin and Swift see.

mod wallets_support;

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use wallets_support::{MAIN, account, wallets};

use alloy_primitives::{Address, U256, address, hex, keccak256};
use alloy_rlp::{Encodable, Header};
use ed25519_dalek::SigningKey;
use hmac::{Hmac, KeyInit, Mac};
use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};
use serde_json::{Value, json};
use sha2::Sha256;
use vigil_core::digest::{SigningKind, signing_digest};
use vigil_core::signed_response::{ResponseHeader, sign_response};
use vigil_core_ffi::{
    Asset, ChipKind, Confirmation, HardwareBinding, HardwareError, HardwareKind, Intent,
    IntentResult, KdfParams, PolicyOutcome, Prepared, ReasonCode, Requester, Seed, Session,
    SignContext, SignError, SignRequest, SlotId, SummaryKind, TrustAnchor, Verdict,
    install_trust_anchor, intent_for_choice, intent_options, max_risk_subjects, provision,
    summarize, unlock, wallet_list_view,
};

const PASSWORD: &[u8] = b"plum orbit cascade 48";
const SECOND_PASSWORD: &[u8] = b"quiet harbour lantern 7";
const SEPOLIA: u64 = 11_155_111;
const BOB: Address = address!("0000000000000000000000000000000000000B0b");
/// An EIP-2612 permit on Sepolia: a document the core reads fully and still never signs.
const PERMIT: &str = r#"{"types":{"EIP712Domain":[{"name":"name","type":"string"},{"name":"version","type":"string"},{"name":"chainId","type":"uint256"},{"name":"verifyingContract","type":"address"}],"Permit":[{"name":"owner","type":"address"},{"name":"spender","type":"address"},{"name":"value","type":"uint256"},{"name":"nonce","type":"uint256"},{"name":"deadline","type":"uint256"}]},"primaryType":"Permit","domain":{"name":"USDC","version":"2","chainId":11155111,"verifyingContract":"0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"},"message":{"owner":"0x00000000000000000000000000000000000A11cE","spender":"0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E","value":"100000000","nonce":"0","deadline":"1796689800"}}"#;
const ALICE_ADDRESS: &str = "0x00000000000000000000000000000000000A11cE";
const FLOOR: KdfParams = KdfParams {
    memory_kib: 65_536,
    iterations: 3,
    parallelism: 1,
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

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn server_key() -> SigningKey {
    SigningKey::from_bytes(&[7u8; 32])
}

fn trust_server() {
    install_trust_anchor(TrustAnchor::Custom {
        public_key: server_key().verifying_key().to_bytes().to_vec(),
    })
    .unwrap();
}

/// A P-256 key standing in for the slot's presence key in the platform keystore.
struct Presence(p256::ecdsa::SigningKey);

impl Presence {
    fn new(seed: u8) -> Self {
        Self(p256::ecdsa::SigningKey::from_slice(&[seed; 32]).unwrap())
    }

    fn public(&self) -> Vec<u8> {
        self.0
            .verifying_key()
            .to_sec1_point(false)
            .as_bytes()
            .to_vec()
    }

    fn confirm(&self, confirm_digest: &[u8]) -> Vec<u8> {
        use p256::ecdsa::signature::Signer as _;
        let mut message = b"VIGIL-CONFIRM-V1\n".to_vec();
        message.extend_from_slice(confirm_digest);
        let signature: p256::ecdsa::Signature = self.0.sign(&message);
        signature.to_der().as_bytes().to_vec()
    }
}

struct Wallet {
    session: Arc<Session>,
    slot_a: Vec<u8>,
    presence: Presence,
}

fn wallet() -> Wallet {
    let presence = Presence::new(1);
    let decoy_presence = Presence::new(2);
    let provisioned = provision(
        Seed::from_entropy(vec![0x7f; 16]).unwrap(),
        PASSWORD.to_vec(),
        FLOOR,
        Some(presence.public()),
        Some(decoy_presence.public()),
        hardware(),
    )
    .unwrap();
    let session = unlock(
        PASSWORD.to_vec(),
        provisioned.slot_a.clone(),
        provisioned.slot_b,
        hardware(),
    )
    .unwrap();
    Wallet {
        session,
        slot_a: provisioned.slot_a,
        presence,
    }
}

fn address_of(session: &Session) -> Address {
    account(session, 0).unwrap().parse().unwrap()
}

/// An EIP-1559 transaction to `to`.
fn eip1559(chain_id: u64, to: Address, value: u64, max_fee: u64) -> Vec<u8> {
    let mut fields = Vec::new();
    chain_id.encode(&mut fields);
    7u64.encode(&mut fields);
    1_000_000_000u64.encode(&mut fields);
    max_fee.encode(&mut fields);
    21_000u64.encode(&mut fields);
    fields.push(0x94);
    fields.extend_from_slice(to.as_slice());
    value.encode(&mut fields);
    fields.push(0x80);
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

fn send(value: u64) -> SignRequest {
    SignRequest::Transaction {
        wallet: MAIN,
        chain_id: SEPOLIA,
        tx: eip1559(SEPOLIA, BOB, value, 3_000_000_000),
    }
}

fn tx_of(request: &SignRequest) -> &[u8] {
    match request {
        SignRequest::Transaction { tx, .. } => tx,
        _ => panic!("not a transaction"),
    }
}

/// A context with no question answered yet.
fn context() -> SignContext {
    SignContext {
        intent: None,
        ..answered()
    }
}

/// The context of a request whose question was answered with the core's own option, which is
/// what `sign` requires wherever options are offered.
fn answered() -> SignContext {
    SignContext {
        requester: Requester::Wallet,
        client_cautions: vec![],
        assets: vec![],
        head: None,
        l1_fee_estimate: None,
        intent: Some(Intent::Derived),
        vaults: vec![],
        permit2_reads: vec![],
    }
}

/// A verdict the server would sign for a plain native send from `from`.
fn simulation_verdict(request: &SignRequest, from: Address, value: u64) -> Verdict {
    verdict_with_risk(request, from, value, &[])
}

fn verdict_with_risk(request: &SignRequest, from: Address, value: u64, risk: &[&str]) -> Verdict {
    let digest = signing_digest(SigningKind::Transaction, SEPOLIA, tx_of(request));
    let body: Value = json!({
        "verdict": "simulation",
        "digest": hex::encode(digest),
        "from": from.to_checksum(None),
        "status": "success",
        "revert_data": null,
        "gas_used": "21000",
        "base_fee_per_gas": "1000000000",
        "block_gas_limit": "60000000",
        "deltas": [{"standard": "native", "token": null, "token_id": null, "amount": format!("-{value}")}],
        "approvals": [],
        "risk_reasons": risk
    });
    let header = ResponseHeader {
        chain_id: SEPOLIA,
        block_number: 100,
        issued_at: now() - 10,
        expires_at: now() + 50,
    };
    let request_hash = [9u8; 32];
    Verdict {
        envelope: sign_response(
            &server_key(),
            &request_hash,
            &header,
            body.to_string().as_bytes(),
        ),
        request_hash: request_hash.to_vec(),
        min_block: 90,
    }
}

/// What the server's risk engine returns for a spender it has nothing against.
fn clean_spender_verdict(spender: &str) -> Verdict {
    clean_verdict(spender, "spender")
}

/// What it returns for the contract a transaction calls, which the app asks about as well.
fn clean_target_verdict(address: Address) -> Verdict {
    clean_verdict(&address.to_checksum(None), "target")
}

fn clean_verdict(address: &str, role: &str) -> Verdict {
    let body: Value = json!({
        "verdict": "risk",
        "chain_id": SEPOLIA.to_string(),
        "address": address,
        "role": role,
        "level": "ok",
        "kind": "contract",
        "reasons": [],
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    });
    let header = ResponseHeader {
        chain_id: SEPOLIA,
        block_number: 100,
        issued_at: now() - 10,
        expires_at: now() + 50,
    };
    let request_hash = [9u8; 32];
    Verdict {
        envelope: sign_response(
            &server_key(),
            &request_hash,
            &header,
            body.to_string().as_bytes(),
        ),
        request_hash: request_hash.to_vec(),
        min_block: 90,
    }
}

fn sign_with_password(
    session: &Session,
    request: &SignRequest,
    verdicts: &[Verdict],
    confirmed: &[u8],
    password: &[u8],
) -> Result<Vec<u8>, SignError> {
    session.sign(
        request.clone(),
        verdicts.to_vec(),
        answered(),
        wallets(session),
        confirmed.to_vec(),
        Confirmation::Password {
            password: password.to_vec(),
        },
        hardware(),
    )
}

fn uint(buf: &mut &[u8]) -> U256 {
    let header = Header::decode(buf).unwrap();
    assert!(!header.list);
    let value = U256::from_be_slice(&buf[..header.payload_length]);
    *buf = &buf[header.payload_length..];
    value
}

/// The address that signed `signed`, an EIP-1559 transaction made from `unsigned`.
fn signer_of(signed: &[u8], unsigned: &[u8]) -> Address {
    assert_eq!(signed[0], 0x02);
    let mut buf = &signed[1..];
    let list = Header::decode(&mut buf).unwrap();
    assert!(list.list && list.payload_length == buf.len());
    // chain, nonce, priority fee, max fee, gas, to, value, data, access list
    for _ in 0..5 {
        uint(&mut buf);
    }
    let to = Header::decode(&mut buf).unwrap();
    buf = &buf[to.payload_length..];
    uint(&mut buf);
    let data = Header::decode(&mut buf).unwrap();
    assert!(!data.list);
    buf = &buf[data.payload_length..];
    let access = Header::decode(&mut buf).unwrap();
    assert!(access.list);
    buf = &buf[access.payload_length..];
    let parity = u8::try_from(uint(&mut buf)).unwrap();
    let r = uint(&mut buf);
    let s = uint(&mut buf);
    assert!(buf.is_empty());

    let signature = Signature::from_scalars(r.to_be_bytes::<32>(), s.to_be_bytes::<32>()).unwrap();
    let key = VerifyingKey::recover_from_prehash(
        keccak256(unsigned).as_slice(),
        &signature,
        RecoveryId::from_byte(parity).unwrap(),
    )
    .unwrap();
    Address::from_word(keccak256(&key.to_sec1_point(false).as_bytes()[1..]))
}

fn reasons(outcome: &PolicyOutcome) -> &[ReasonCode] {
    match outcome {
        PolicyOutcome::Allowed => &[],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons,
    }
}

#[test]
fn a_prepared_sheet_confirmed_with_the_password_signs_a_valid_eip1559_transaction() {
    trust_server();
    let w = wallet();
    let request = send(1_000);
    let verdict = simulation_verdict(&request, address_of(&w.session), 1_000);

    let prepared = w
        .session
        .prepare(
            request.clone(),
            vec![verdict.clone(), clean_target_verdict(BOB)],
            answered(),
            wallets(&w.session),
        )
        .unwrap();
    assert_eq!(prepared.outcome, PolicyOutcome::Allowed);
    assert_eq!(prepared.digest.len(), 32);
    assert_eq!(prepared.confirm_digest.len(), 32);
    assert_eq!(
        prepared.summary.from.address,
        address_of(&w.session).to_checksum(None)
    );
    assert!(prepared.summary.simulation.is_some());

    let signed = sign_with_password(
        &w.session,
        &request,
        &[verdict, clean_target_verdict(BOB)],
        &prepared.confirm_digest,
        PASSWORD,
    )
    .unwrap();
    assert_eq!(signer_of(&signed, tx_of(&request)), address_of(&w.session));
}

#[test]
fn a_presence_confirmation_signs_and_an_empty_or_foreign_one_does_not() {
    trust_server();
    let w = wallet();
    let request = send(5);
    let verdict = simulation_verdict(&request, address_of(&w.session), 5);
    let prepared = w
        .session
        .prepare(
            request.clone(),
            vec![verdict.clone()],
            answered(),
            wallets(&w.session),
        )
        .unwrap();
    let attempt = |signature: Vec<u8>, confirmed: &[u8]| {
        w.session.sign(
            request.clone(),
            vec![verdict.clone()],
            answered(),
            wallets(&w.session),
            confirmed.to_vec(),
            Confirmation::Presence { signature },
            hardware(),
        )
    };

    let signed = attempt(
        w.presence.confirm(&prepared.confirm_digest),
        &prepared.confirm_digest,
    )
    .unwrap();
    assert_eq!(signer_of(&signed, tx_of(&request)), address_of(&w.session));

    // Nothing was confirmed.
    assert_eq!(
        attempt(vec![], &prepared.confirm_digest),
        Err(SignError::ConfirmationInvalid)
    );
    // Confirmed something else, or by another key.
    assert_eq!(
        attempt(w.presence.confirm(&[0; 32]), &prepared.confirm_digest),
        Err(SignError::ConfirmationInvalid)
    );
    assert_eq!(
        attempt(
            Presence::new(9).confirm(&prepared.confirm_digest),
            &prepared.confirm_digest
        ),
        Err(SignError::ConfirmationInvalid)
    );
}

#[test]
fn a_missing_wrong_or_empty_password_does_not_sign() {
    trust_server();
    let w = wallet();
    let request = send(5);
    let prepared = w
        .session
        .prepare(request.clone(), vec![], answered(), wallets(&w.session))
        .unwrap();
    for password in [&b""[..], b"000000", b"12345", &[0xff; 64]] {
        assert_eq!(
            sign_with_password(
                &w.session,
                &request,
                &[],
                &prepared.confirm_digest,
                password
            ),
            Err(SignError::ConfirmationInvalid)
        );
    }
}

#[test]
fn a_confirmation_for_another_sheet_is_refused() {
    trust_server();
    let w = wallet();
    let request = send(1_000);
    let verdict = simulation_verdict(&request, address_of(&w.session), 1_000);
    let prepared = w
        .session
        .prepare(
            request.clone(),
            vec![verdict.clone()],
            answered(),
            wallets(&w.session),
        )
        .unwrap();

    // The sheet the user confirmed was for a different amount.
    let other = send(9_000);
    let other_prepared = w
        .session
        .prepare(
            other.clone(),
            vec![simulation_verdict(&other, address_of(&w.session), 9_000)],
            answered(),
            wallets(&w.session),
        )
        .unwrap();
    assert_eq!(
        sign_with_password(
            &w.session,
            &request,
            std::slice::from_ref(&verdict),
            &other_prepared.confirm_digest,
            PASSWORD
        ),
        Err(SignError::ConfirmationInvalid)
    );

    // Any change to the digest, or one of the wrong length.
    let mut flipped = prepared.confirm_digest.clone();
    flipped[31] ^= 1;
    for confirmed in [
        flipped,
        vec![0; 32],
        prepared.digest.clone(),
        prepared.confirm_digest[..31].to_vec(),
        [prepared.confirm_digest.clone(), vec![0]].concat(),
        vec![],
    ] {
        assert_eq!(
            sign_with_password(
                &w.session,
                &request,
                std::slice::from_ref(&verdict),
                &confirmed,
                PASSWORD
            ),
            Err(SignError::ConfirmationInvalid)
        );
    }

    // The verdict that made the sheet safe is gone: the sheet is now a different one.
    assert_eq!(
        sign_with_password(
            &w.session,
            &request,
            &[],
            &prepared.confirm_digest,
            PASSWORD
        ),
        Err(SignError::ConfirmationInvalid)
    );

    // The confirmed digest still signs the sheet it was made for.
    assert!(
        sign_with_password(
            &w.session,
            &request,
            &[verdict],
            &prepared.confirm_digest,
            PASSWORD
        )
        .is_ok()
    );
}

#[test]
fn a_refused_request_is_shown_but_never_signed() {
    trust_server();
    let w = wallet();
    // A chain the wallet does not know.
    let request = SignRequest::Transaction {
        wallet: MAIN,
        chain_id: 999_999,
        tx: eip1559(999_999, BOB, 1, 3_000_000_000),
    };
    let prepared = w
        .session
        .prepare(request.clone(), vec![], answered(), wallets(&w.session))
        .unwrap();
    assert!(matches!(&prepared.outcome, PolicyOutcome::Blocked { .. }));
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::UnknownChain));

    match sign_with_password(
        &w.session,
        &request,
        &[],
        &prepared.confirm_digest,
        PASSWORD,
    ) {
        Err(SignError::Refused { reasons }) => assert!(reasons.contains(&ReasonCode::UnknownChain)),
        other => panic!("expected a refusal, got {other:?}"),
    }
}

#[test]
fn a_red_request_is_blocked_whatever_is_confirmed() {
    trust_server();
    let w = wallet();
    // A fee a thousand times the block's base fee.
    let request = SignRequest::Transaction {
        wallet: MAIN,
        chain_id: SEPOLIA,
        tx: eip1559(SEPOLIA, BOB, 1, 1_000_000_000_000),
    };
    let mut context = answered();
    context.head = Some(vigil_core_ffi::ChainHead {
        base_fee_per_gas: "1000000000".to_owned(),
        gas_limit: 30_000_000,
        timestamp: now(),
    });
    let prepared = w
        .session
        .prepare(
            request.clone(),
            vec![],
            context.clone(),
            wallets(&w.session),
        )
        .unwrap();
    assert!(matches!(&prepared.outcome, PolicyOutcome::Blocked { .. }));
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::FeeAbsurd));

    let attempt = |confirmation| {
        w.session.sign(
            request.clone(),
            vec![],
            context.clone(),
            wallets(&w.session),
            prepared.confirm_digest.clone(),
            confirmation,
            hardware(),
        )
    };
    for confirmation in [
        Confirmation::Password {
            password: PASSWORD.to_vec(),
        },
        Confirmation::Presence {
            signature: w.presence.confirm(&prepared.confirm_digest),
        },
    ] {
        match attempt(confirmation) {
            Err(SignError::Blocked { reasons }) => {
                assert!(reasons.contains(&ReasonCode::FeeAbsurd))
            }
            other => panic!("expected a block, got {other:?}"),
        }
    }
}

#[test]
fn the_servers_risk_reasons_reach_the_sheet_and_the_gate() {
    trust_server();
    let w = wallet();
    let from = address_of(&w.session);
    let request = send(7);
    let confirm = |reasons: &[&str]| {
        let verdict = verdict_with_risk(&request, from, 7, reasons);
        let prepared = w
            .session
            .prepare(
                request.clone(),
                vec![verdict.clone(), clean_target_verdict(BOB)],
                answered(),
                wallets(&w.session),
            )
            .unwrap();
        let signed = sign_with_password(
            &w.session,
            &request,
            &[verdict, clean_target_verdict(BOB)],
            &prepared.confirm_digest,
            PASSWORD,
        );
        (prepared, signed)
    };
    let (clean, signed) = confirm(&[]);
    assert!(matches!(clean.outcome, PolicyOutcome::Allowed));
    assert!(signed.is_ok());

    let (young, signed) = confirm(&["spender_young"]);
    assert!(matches!(young.outcome, PolicyOutcome::Caution { .. }));
    assert_eq!(reasons(&young.outcome), [ReasonCode::SpenderYoung]);
    assert!(signed.is_ok());

    let (red, signed) = confirm(&["phishing_address"]);
    assert!(matches!(red.outcome, PolicyOutcome::Blocked { .. }));
    assert_eq!(reasons(&red.outcome), [ReasonCode::PhishingAddress]);
    assert!(matches!(signed, Err(SignError::Blocked { .. })));
}

fn permit_for(signer: Address, value: &str) -> SignRequest {
    let json = PERMIT
        .replace(
            "0x00000000000000000000000000000000000A11cE",
            &signer.to_string(),
        )
        .replace("\"100000000\"", &format!("\"{value}\""));
    SignRequest::TypedData {
        wallet: MAIN,
        chain_id: SEPOLIA,
        json: json.into_bytes(),
    }
}

#[test]
fn a_permit_is_signed_after_confirmation_over_its_eip712_digest() {
    trust_server();
    let w = wallet();
    let signer = address_of(&w.session);
    let request = permit_for(signer, "100000000");
    let spender = clean_spender_verdict("0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E");
    let prepared = w
        .session
        .prepare(
            request.clone(),
            vec![spender.clone()],
            answered(),
            wallets(&w.session),
        )
        .unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Caution { .. }));
    assert_eq!(prepared.summary.kind, SummaryKind::TypedData);
    assert!(prepared.summary.typed_data.is_some());
    let signature = sign_with_password(
        &w.session,
        &request,
        &[spender],
        &prepared.confirm_digest,
        PASSWORD,
    )
    .unwrap();
    assert_eq!(signature.len(), 65);
    assert!(matches!(signature[64], 27 | 28));
}

#[test]
fn an_unlimited_permit_to_an_unchecked_spender_is_blocked_and_never_signed() {
    trust_server();
    let w = wallet();
    let max = "115792089237316195423570985008687907853269984665640564039457584007913129639935";
    let request = permit_for(address_of(&w.session), max);
    let prepared = w
        .session
        .prepare(request.clone(), vec![], answered(), wallets(&w.session))
        .unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Blocked { .. }));
    assert!(matches!(
        sign_with_password(
            &w.session,
            &request,
            &[],
            &prepared.confirm_digest,
            PASSWORD
        ),
        Err(SignError::Blocked { .. })
    ));
}

#[test]
fn typed_data_for_another_account_or_chain_is_refused() {
    trust_server();
    let w = wallet();
    let other_owner = permit_for(ALICE_ADDRESS.parse().unwrap(), "1");
    let prepared = w
        .session
        .prepare(other_owner, vec![], context(), wallets(&w.session));
    assert!(matches!(prepared, Err(SignError::Refused { .. })));
    let SignRequest::TypedData { wallet, json, .. } = permit_for(address_of(&w.session), "1")
    else {
        panic!("typed data")
    };
    let wrong_chain = SignRequest::TypedData {
        wallet,
        chain_id: 1,
        json,
    };
    let prepared = w
        .session
        .prepare(wrong_chain.clone(), vec![], context(), wallets(&w.session))
        .unwrap();
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::DomainChainMismatch));
    assert!(matches!(
        sign_with_password(
            &w.session,
            &wrong_chain,
            &[],
            &prepared.confirm_digest,
            PASSWORD
        ),
        Err(SignError::Refused { .. })
    ));
}

#[test]
fn the_duress_slot_signs_with_its_own_key_and_its_own_verdicts() {
    trust_server();
    let w = wallet();
    let real = address_of(&w.session);
    let sealed = w
        .session
        .seal_other(
            Some(PASSWORD.to_vec()),
            SECOND_PASSWORD.to_vec(),
            Some(Presence::new(2).public()),
            hardware(),
        )
        .unwrap();
    let decoy = unlock(
        SECOND_PASSWORD.to_vec(),
        w.slot_a.clone(),
        sealed.slot,
        hardware(),
    )
    .unwrap();
    assert_eq!(decoy.slot().unwrap(), SlotId::B);
    let decoy_address = address_of(&decoy);
    assert_ne!(decoy_address, real);

    let request = send(1_000);
    // A verdict that names the real address does not count for the decoy.
    let foreign = simulation_verdict(&request, real, 1_000);
    let unverified = decoy
        .prepare(
            request.clone(),
            vec![foreign.clone()],
            answered(),
            wallets(&decoy),
        )
        .unwrap();
    assert!(reasons(&unverified.outcome).contains(&ReasonCode::VerdictUnavailable));
    assert!(unverified.summary.simulation.is_none());

    let own = simulation_verdict(&request, decoy_address, 1_000);
    let prepared = decoy
        .prepare(
            request.clone(),
            vec![own.clone(), clean_target_verdict(BOB)],
            answered(),
            wallets(&decoy),
        )
        .unwrap();
    assert_eq!(prepared.outcome, PolicyOutcome::Allowed);
    assert_eq!(
        prepared.summary.from.address,
        decoy_address.to_checksum(None)
    );

    let signed = decoy
        .sign(
            request.clone(),
            vec![own.clone(), clean_target_verdict(BOB)],
            answered(),
            wallets(&decoy),
            prepared.confirm_digest.clone(),
            Confirmation::Password {
                password: SECOND_PASSWORD.to_vec(),
            },
            hardware(),
        )
        .unwrap();
    assert_eq!(signer_of(&signed, tx_of(&request)), decoy_address);

    // The real password is not a confirmation in the duress session, nor the duress password a way to
    // sign as the real persona.
    assert_eq!(
        sign_with_password(
            &decoy,
            &request,
            &[own, clean_target_verdict(BOB)],
            &prepared.confirm_digest,
            PASSWORD
        ),
        Err(SignError::ConfirmationInvalid)
    );
    let real_prepared = w
        .session
        .prepare(send(1_000), vec![], answered(), wallets(&w.session))
        .unwrap();
    assert_eq!(
        sign_with_password(
            &w.session,
            &send(1_000),
            &[],
            &real_prepared.confirm_digest,
            SECOND_PASSWORD
        ),
        Err(SignError::ConfirmationInvalid)
    );
}

#[test]
fn a_locked_session_prepares_and_signs_nothing() {
    trust_server();
    let w = wallet();
    let request = send(5);
    let prepared = w
        .session
        .prepare(request.clone(), vec![], context(), wallets(&w.session))
        .unwrap();
    let list = wallets(&w.session);
    w.session.lock();
    assert_eq!(
        w.session
            .prepare(request.clone(), vec![], context(), list.clone())
            .err(),
        Some(SignError::Locked)
    );
    assert_eq!(
        w.session.sign(
            request,
            vec![],
            context(),
            list,
            prepared.confirm_digest,
            Confirmation::Password {
                password: PASSWORD.to_vec(),
            },
            hardware(),
        ),
        Err(SignError::Locked)
    );
}

#[test]
fn bad_inputs_are_refused_as_malformed() {
    trust_server();
    let w = wallet();
    let request = send(5);
    // A wallet the list does not hold.
    let unknown = SignRequest::Transaction {
        wallet: 99,
        chain_id: SEPOLIA,
        tx: tx_of(&request).to_vec(),
    };
    // Numbers that are not plain decimals.
    for bad in ["", "01", "-1", "1.5", "0x10", " 1", &"9".repeat(79)] {
        let mut context = context();
        context.l1_fee_estimate = Some(bad.to_owned());
        assert_eq!(
            w.session
                .prepare(request.clone(), vec![], context, wallets(&w.session))
                .err(),
            Some(SignError::Refused {
                reasons: vec![ReasonCode::MalformedInput]
            }),
            "{bad:?}"
        );
    }
    assert_eq!(
        w.session
            .prepare(unknown, vec![], context(), wallets(&w.session))
            .err(),
        Some(SignError::Refused {
            reasons: vec![ReasonCode::WalletNotListed]
        })
    );
    // Garbage bytes cannot be decoded at all.
    let garbage = SignRequest::Transaction {
        wallet: MAIN,
        chain_id: SEPOLIA,
        tx: vec![0xff; 10],
    };
    assert!(matches!(
        w.session
            .prepare(garbage, vec![], context(), wallets(&w.session))
            .err(),
        Some(SignError::Refused { .. })
    ));
}

#[test]
fn the_advisory_summary_matches_what_the_session_prepares() {
    trust_server();
    let w = wallet();
    let from = address_of(&w.session);
    let request = send(1_000);
    let verdict = simulation_verdict(&request, from, 1_000);

    let advisory: Prepared = summarize(
        request.clone(),
        vec![verdict.clone()],
        context(),
        from.to_checksum(None),
    )
    .unwrap();
    let prepared = w
        .session
        .prepare(
            request.clone(),
            vec![verdict],
            context(),
            wallets(&w.session),
        )
        .unwrap();
    // The preview has no list to name the wallet from; everything else is the same sheet.
    assert_eq!(prepared.summary.from.name, "Main");
    let mut unnamed = prepared;
    unnamed.summary.from.name = String::new();
    assert_eq!(advisory, unnamed);

    assert_eq!(
        summarize(request, vec![], context(), "not an address".to_owned()).err(),
        Some(SignError::Refused {
            reasons: vec![ReasonCode::MalformedInput]
        })
    );
}

#[test]
fn the_summary_carries_whether_the_stated_intent_was_compared() {
    trust_server();
    let from = address_of(&wallet().session);
    let request = send(1_000);
    let said = Intent::Send {
        asset: Asset::Native,
        recipient: BOB.to_checksum(None),
        amount: "1000".to_owned(),
    };
    let ask = |verdicts: Vec<Verdict>, intent: Option<Intent>| {
        let context = SignContext {
            intent,
            ..context()
        };
        summarize(request.clone(), verdicts, context, from.to_checksum(None))
            .unwrap()
            .summary
            .intent_status
    };
    let verdict = simulation_verdict(&request, from, 1_000);
    assert_eq!(ask(vec![verdict.clone()], None), None);
    assert_eq!(
        ask(vec![verdict], Some(said.clone())),
        Some(IntentResult::Matched)
    );
    assert_eq!(ask(vec![], Some(said)), Some(IntentResult::NotCompared));
}

#[test]
fn a_picked_option_cannot_be_swapped_between_the_comparison_and_the_signature() {
    trust_server();
    let w = wallet();
    let from = address_of(&w.session).to_checksum(None);
    let request = send(1_000);
    let verdict = simulation_verdict(&request, address_of(&w.session), 1_000);

    let chips = intent_options(request.clone(), from.clone(), Vec::new())
        .unwrap()
        .unwrap()
        .chips;
    let id_of = |kind: ChipKind| chips.iter().find(|c| c.kind == kind).unwrap().id.clone();
    let picked = |id: &str| SignContext {
        intent: Some(
            intent_for_choice(request.clone(), from.clone(), Vec::new(), id.to_owned()).unwrap(),
        ),
        ..context()
    };

    let compare = |id: String| {
        w.session
            .compare_choice(
                request.clone(),
                vec![verdict.clone()],
                context(),
                wallets(&w.session),
                id,
            )
            .unwrap()
    };
    let derived = compare(id_of(ChipKind::Derived));
    assert_eq!(derived.status, Some(IntentResult::Acknowledged));
    assert!(!derived.blocked);
    let decoy = compare(id_of(ChipKind::Decoy));
    assert_eq!(decoy.status, Some(IntentResult::Mismatch));
    assert!(decoy.blocked && !decoy.hold_required);
    let unsure = compare(id_of(ChipKind::NotSure));
    assert_eq!(unsure.status, Some(IntentResult::Unsure));
    assert!(unsure.hold_required && !unsure.blocked);

    let sign_as = |ctx: SignContext| {
        w.session.sign(
            request.clone(),
            vec![verdict.clone()],
            ctx,
            wallets(&w.session),
            derived.prepared.confirm_digest.clone(),
            Confirmation::Presence {
                signature: w.presence.confirm(&derived.prepared.confirm_digest),
            },
            hardware(),
        )
    };
    assert_eq!(
        sign_as(picked(&id_of(ChipKind::NotSure))).err(),
        Some(SignError::ConfirmationInvalid)
    );
    assert!(sign_as(picked(&id_of(ChipKind::Derived))).is_ok());
    assert!(
        intent_for_choice(request, from, Vec::new(), "decoy_made_up".to_owned()).is_err(),
        "an id the request was not offered"
    );
}

fn send_from(wallet: u32, value: u64) -> SignRequest {
    SignRequest::Transaction {
        wallet,
        chain_id: SEPOLIA,
        tx: eip1559(SEPOLIA, BOB, value, 3_000_000_000),
    }
}

/// A pick compared for any listed wallet must carry that wallet's signer and name, or the
/// digest the user confirms is not the one `sign` rebuilds.
#[test]
fn a_picked_option_signs_for_a_second_derived_wallet_and_an_imported_key() {
    trust_server();
    let w = wallet();
    let second = w
        .session
        .wallet_add_derived(wallets(&w.session), "Spending".into())
        .unwrap();
    let imported = w
        .session
        .wallet_import(second.list.clone(), vec![0x11; 32], "Old key".into())
        .unwrap();
    for (entry, name) in [(second.entry, "Spending"), (imported.entry, "Old key")] {
        let list = imported.list.clone();
        let request = send_from(entry.id, 1_000);
        let from: Address = entry.address.parse().unwrap();
        let verdict = simulation_verdict(&request, from, 1_000);
        let chips = intent_options(request.clone(), entry.address.clone(), Vec::new())
            .unwrap()
            .unwrap()
            .chips;
        let derived_id = chips
            .iter()
            .find(|c| c.kind == ChipKind::Derived)
            .unwrap()
            .id
            .clone();
        let picked = w
            .session
            .compare_choice(
                request.clone(),
                vec![verdict.clone()],
                context(),
                list.clone(),
                derived_id,
            )
            .unwrap();
        assert_eq!(picked.prepared.summary.from.name, name);
        assert_eq!(picked.prepared.summary.from.address, entry.address);
        let context = SignContext {
            intent: Some(picked.intent.clone()),
            ..context()
        };
        let confirm = picked.prepared.confirm_digest.clone();
        // The sheet `prepare` builds for the same context is the one that was compared.
        let again = w
            .session
            .prepare(
                request.clone(),
                vec![verdict.clone()],
                context.clone(),
                list.clone(),
            )
            .unwrap();
        assert_eq!(again.confirm_digest, confirm);
        assert!(
            w.session
                .sign(
                    request,
                    vec![verdict],
                    context,
                    list,
                    confirm.clone(),
                    Confirmation::Presence {
                        signature: w.presence.confirm(&confirm),
                    },
                    hardware(),
                )
                .is_ok(),
            "{name}"
        );
    }
}

#[test]
fn a_request_with_options_is_not_signed_before_the_question_is_answered() {
    trust_server();
    let w = wallet();
    let request = send(1_000);
    let verdict = simulation_verdict(&request, address_of(&w.session), 1_000);
    let prepared = w
        .session
        .prepare(
            request.clone(),
            vec![verdict.clone()],
            context(),
            wallets(&w.session),
        )
        .unwrap();
    let result = w.session.sign(
        request,
        vec![verdict],
        context(),
        wallets(&w.session),
        prepared.confirm_digest.clone(),
        Confirmation::Presence {
            signature: w.presence.confirm(&prepared.confirm_digest),
        },
        hardware(),
    );
    assert_eq!(
        result.err(),
        Some(SignError::Refused {
            reasons: vec![ReasonCode::MalformedInput]
        })
    );
}

#[test]
fn an_intent_the_core_did_not_offer_is_refused_where_options_exist() {
    trust_server();
    let w = wallet();
    let from = address_of(&w.session);
    let request = send(1_000);
    let verdict = simulation_verdict(&request, from, 1_000);
    let said = Intent::Send {
        asset: Asset::Native,
        recipient: BOB.to_checksum(None),
        amount: "1000".to_owned(),
    };
    let context = SignContext {
        intent: Some(said),
        ..context()
    };
    let prepared = w
        .session
        .prepare(
            request.clone(),
            vec![verdict.clone()],
            context.clone(),
            wallets(&w.session),
        )
        .unwrap();
    let result = w.session.sign(
        request,
        vec![verdict],
        context,
        wallets(&w.session),
        prepared.confirm_digest.clone(),
        Confirmation::Presence {
            signature: w.presence.confirm(&prepared.confirm_digest),
        },
        hardware(),
    );
    assert_eq!(
        result.err(),
        Some(SignError::Refused {
            reasons: vec![ReasonCode::MalformedInput]
        })
    );
}

// The app asks the server about this many addresses and no more; the core blocks anything that
// names more, so the two must read the same number.
#[test]
fn the_app_reads_how_many_addresses_it_may_ask_about_from_the_core() {
    assert_eq!(
        usize::try_from(max_risk_subjects()),
        Ok(vigil_core::policy::MAX_RISK_SUBJECTS)
    );
}

#[test]
fn the_sheet_names_the_listed_wallet_that_signs() {
    trust_server();
    let w = wallet();
    let prepared = w
        .session
        .prepare(send(5), vec![], context(), wallets(&w.session))
        .unwrap();
    assert_eq!(prepared.summary.from.name, "Main");
    assert_eq!(
        prepared.summary.from.address,
        address_of(&w.session).to_checksum(None)
    );
}

#[test]
fn only_a_listed_wallet_that_holds_a_key_can_sign() {
    trust_server();
    let w = wallet();
    let watched = w
        .session
        .wallet_add_watch(wallets(&w.session), BOB.to_checksum(None), "Bob".into())
        .unwrap();
    let refused = |reason| {
        Some(SignError::Refused {
            reasons: vec![reason],
        })
    };
    let as_watch = SignRequest::Transaction {
        wallet: watched.entry.id,
        chain_id: SEPOLIA,
        tx: tx_of(&send(5)).to_vec(),
    };
    assert_eq!(
        w.session
            .prepare(as_watch.clone(), vec![], context(), watched.list.clone())
            .err(),
        refused(ReasonCode::WatchOnly)
    );
    assert_eq!(
        w.session
            .sign(
                as_watch,
                vec![],
                context(),
                watched.list,
                vec![0; 32],
                Confirmation::Password {
                    password: PASSWORD.to_vec(),
                },
                hardware(),
            )
            .err(),
        refused(ReasonCode::WatchOnly)
    );
    // A list that says account 0 now guards a vault does not sign with it.
    let mut reserved = wallets(&w.session);
    reserved[5] = 1;
    assert_eq!(
        w.session
            .prepare(send(5), vec![], context(), reserved)
            .err(),
        refused(ReasonCode::AccountReserved)
    );
    // A list that cannot be read lists nothing.
    assert_eq!(
        w.session
            .prepare(send(5), vec![], context(), vec![0; 12])
            .err(),
        refused(ReasonCode::WalletNotListed)
    );
}

#[test]
fn the_fallback_list_signs_with_its_one_wallet_and_nothing_else() {
    trust_server();
    let w = wallet();
    let fallback = w.session.wallet_list_fallback().unwrap();
    let only = wallet_list_view(fallback.clone()).unwrap().entries[0].id;
    let request = |wallet| SignRequest::Transaction {
        wallet,
        chain_id: SEPOLIA,
        tx: tx_of(&send(5)).to_vec(),
    };
    let prepared = w
        .session
        .prepare(request(only), vec![], context(), fallback.clone())
        .unwrap();
    assert_eq!(
        prepared.summary.from.address,
        address_of(&w.session).to_checksum(None)
    );
    for other in [MAIN, MAIN + 1] {
        assert_eq!(
            w.session
                .prepare(request(other), vec![], context(), fallback.clone())
                .err(),
            Some(SignError::Refused {
                reasons: vec![ReasonCode::WalletNotListed]
            })
        );
    }
}

#[test]
fn a_something_else_pick_is_reported_as_described_and_never_as_compared() {
    trust_server();
    let w = wallet();
    let from = address_of(&w.session).to_checksum(None);
    let request = SignRequest::PersonalMessage {
        wallet: MAIN,
        chain_id: SEPOLIA,
        message: b"Sign in to Example".to_vec(),
    };
    let chips = intent_options(request.clone(), from.clone(), Vec::new())
        .unwrap()
        .unwrap()
        .chips;
    let derived = chips.iter().find(|c| c.kind == ChipKind::Derived).unwrap();
    let result = w
        .session
        .compare_choice(
            request,
            vec![],
            context(),
            wallets(&w.session),
            derived.id.clone(),
        )
        .unwrap();
    assert_eq!(result.status, Some(IntentResult::Described));
    assert!(!result.blocked);
}

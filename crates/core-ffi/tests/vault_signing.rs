#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

//! Vault requests through the native signer: the one-transaction creation, and the admin
//! change that only the password can confirm.

mod wallets_support;

use std::sync::Arc;
use wallets_support::{MAIN, account, wallets};

use hmac::{Hmac, KeyInit, Mac};
use sha2::Sha256;
use vigil_core_ffi::{
    Confirmation, HardwareBinding, HardwareError, HardwareKind, KdfParams, PolicyOutcome,
    ReasonCode, Requester, Seed, Session, SignContext, SignError, SignRequest, SlotId,
    VaultActionKind, VaultConfig, VaultParams, VaultRef, VaultRole, provision,
    replace_guardian_request, replace_guardian_request_matching, unlock, vault_plan,
};

const PASSWORD: &[u8] = b"plum orbit cascade 48";
const GUARDIAN: &str = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const NEW_GUARDIAN: &str = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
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

fn public(seed: u8) -> Vec<u8> {
    p256::ecdsa::SigningKey::from_slice(&[seed; 32])
        .unwrap()
        .verifying_key()
        .to_sec1_point(false)
        .as_bytes()
        .to_vec()
}

fn session() -> Arc<Session> {
    let provisioned = provision(
        Seed::from_entropy(vec![0x7f; 16]).unwrap(),
        PASSWORD.to_vec(),
        FLOOR,
        Some(public(1)),
        Some(public(2)),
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

fn context() -> SignContext {
    SignContext {
        requester: Requester::Wallet,
        client_cautions: vec![],
        assets: vec![],
        head: None,
        l1_fee_estimate: None,
        intent: None,
        vaults: vec![],
        permit2_reads: vec![],
    }
}

/// The install holds the vault, which the policy requires before it accepts a core-built change.
fn holding(config: &VaultConfig) -> SignContext {
    SignContext {
        vaults: vec![VaultRef {
            role: VaultRole::Owner,
            chain_id: config.chain_id,
            safe: config.safe.clone(),
            delay: config.delay.clone(),
            canceller: config.canceller.clone(),
            guardian: config.guardian.clone(),
            owner: config.owner.clone(),
        }],
        ..context()
    }
}

fn params(owner: String) -> VaultParams {
    VaultParams {
        chain_id: 84_532,
        owner,
        guardian: GUARDIAN.into(),
        cooldown_secs: 86_400,
        salt: vec![5; 32],
    }
}

fn create(owner: String) -> SignRequest {
    SignRequest::VaultCreate {
        wallet: MAIN,
        params: params(owner),
        nonce: 0,
        max_fee_per_gas: "2000000000".into(),
        max_priority_fee_per_gas: "1000000".into(),
    }
}

fn sign(
    session: &Session,
    request: &SignRequest,
    context: SignContext,
    confirmed: &[u8],
) -> Result<Vec<u8>, SignError> {
    session.sign(
        request.clone(),
        vec![],
        context,
        wallets(session),
        confirmed.to_vec(),
        Confirmation::Password {
            password: PASSWORD.to_vec(),
        },
        hardware(),
    )
}

#[test]
fn a_vault_creation_is_prepared_and_signed_with_the_password() {
    let session = session();
    let request = create(account(&session, 0).unwrap());
    let prepared = session
        .prepare(request.clone(), vec![], context(), wallets(&session))
        .unwrap();
    // Setting up a vault deploys contracts, so it is held as a contract call however clean
    // the answers for its targets are; the password still signs it.
    assert_eq!(
        prepared.outcome,
        PolicyOutcome::Caution {
            reasons: vec![ReasonCode::ContractCall]
        }
    );
    let vault = prepared.summary.vault.unwrap();
    assert_eq!(vault.kind, VaultActionKind::Create);
    let signed = sign(&session, &request, context(), &prepared.confirm_digest).unwrap();
    assert_eq!(signed[0], 0x02);
}

#[test]
fn a_creation_for_another_owner_is_refused() {
    let session = session();
    let request = create(GUARDIAN.into());
    assert!(matches!(
        session.prepare(request.clone(), vec![], context(), wallets(&session)),
        Err(SignError::Refused { .. })
    ));
    assert!(sign(&session, &request, context(), &[0; 32]).is_err());
}

#[test]
fn a_malformed_creation_is_refused_without_a_panic() {
    let session = session();
    let mut bad = create(account(&session, 0).unwrap());
    if let SignRequest::VaultCreate {
        max_fee_per_gas, ..
    } = &mut bad
    {
        *max_fee_per_gas = "1.5".into();
    }
    assert!(matches!(
        session.prepare(bad, vec![], context(), wallets(&session)),
        Err(SignError::Refused { .. })
    ));
}

fn replacement(session: &Session) -> (VaultConfig, vigil_core_ffi::ReplaceGuardian) {
    let owner = account(session, 0).unwrap();
    let config = vault_plan(params(owner.clone())).unwrap().config;
    let request = replace_guardian_request(
        config.clone(),
        vec![GUARDIAN.into(), owner],
        vec![config.canceller.clone(), config.delay.clone()],
        NEW_GUARDIAN.into(),
        "1".into(),
    )
    .unwrap();
    (config, request)
}

#[test]
fn a_guardian_replacement_is_signable_only_with_its_ticket_and_the_password() {
    let session = session();
    let (config, replacement) = replacement(&session);
    assert_eq!(replacement.tx.safe, config.safe);

    let with_ticket = SignRequest::SafeTx {
        wallet: MAIN,
        tx: replacement.tx.clone(),
        ticket: Some(replacement.ticket.clone()),
    };
    let prepared = session
        .prepare(
            with_ticket.clone(),
            vec![],
            holding(&config),
            wallets(&session),
        )
        .unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Guarded { .. }));
    assert_eq!(
        prepared.summary.vault.unwrap().kind,
        VaultActionKind::ReplaceGuardian
    );
    let signature = sign(
        &session,
        &with_ticket,
        holding(&config),
        &prepared.confirm_digest,
    )
    .unwrap();
    assert_eq!(signature.len(), 65);

    // The same transaction without the ticket is an admin call the policy refuses.
    let without = SignRequest::SafeTx {
        wallet: MAIN,
        tx: replacement.tx.clone(),
        ticket: None,
    };
    match session.prepare(without, vec![], holding(&config), wallets(&session)) {
        Ok(prepared) => assert!(!matches!(prepared.outcome, PolicyOutcome::Allowed)),
        Err(error) => assert!(matches!(error, SignError::Refused { .. })),
    }

    // A ticket does not carry over to a changed transaction.
    let mut changed = replacement.tx;
    changed.nonce = "2".into();
    let forged = SignRequest::SafeTx {
        wallet: MAIN,
        tx: changed,
        ticket: Some(replacement.ticket),
    };
    let prepared = session.prepare(forged, vec![], holding(&config), wallets(&session));
    assert!(!matches!(
        prepared,
        Ok(vigil_core_ffi::Prepared {
            outcome: PolicyOutcome::Guarded { .. },
            ..
        })
    ));
}

#[test]
fn a_replacement_is_not_honoured_for_a_vault_that_records_another_guardian() {
    let session = session();
    let (config, replacement) = replacement(&session);
    let mut held = holding(&config);
    for recorded in [NEW_GUARDIAN, "0x0000000000000000000000000000000000000000"] {
        held.vaults[0].guardian = recorded.into();
        let request = SignRequest::SafeTx {
            wallet: MAIN,
            tx: replacement.tx.clone(),
            ticket: Some(replacement.ticket.clone()),
        };
        let prepared = session
            .prepare(request, vec![], held.clone(), wallets(&session))
            .unwrap();
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{recorded}"
        );
    }
}

#[test]
fn a_replacement_for_reads_that_are_not_this_vault_is_refused() {
    let session = session();
    let owner = account(&session, 0).unwrap();
    let config = vault_plan(params(owner.clone())).unwrap().config;
    let error = replace_guardian_request(
        config.clone(),
        vec![owner],
        vec![config.delay.clone()],
        NEW_GUARDIAN.into(),
        "1".into(),
    )
    .unwrap_err();
    assert!(matches!(error, SignError::Refused { .. }));
}

#[test]
fn the_guardian_signs_the_owners_exact_transaction_through_its_own_ticket() {
    let session = session();
    let (config, owners) = replacement(&session);
    let guardians_reads = (
        vec![GUARDIAN.to_string(), account(&session, 0).unwrap()],
        vec![config.canceller.clone(), config.delay.clone()],
    );
    let ours = replace_guardian_request_matching(
        config.clone(),
        guardians_reads.0.clone(),
        guardians_reads.1.clone(),
        NEW_GUARDIAN.into(),
        "1".into(),
        owners.tx.clone(),
    )
    .unwrap();
    assert_eq!(ours.tx, owners.tx);
    assert_eq!(ours.config, owners.config);

    let request = SignRequest::SafeTx {
        wallet: MAIN,
        tx: ours.tx,
        ticket: Some(ours.ticket),
    };
    let prepared = session
        .prepare(request.clone(), vec![], holding(&config), wallets(&session))
        .unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Guarded { .. }));

    let mut changed = owners.tx;
    changed.data[40] ^= 1;
    let refused = replace_guardian_request_matching(
        config,
        guardians_reads.0,
        guardians_reads.1,
        NEW_GUARDIAN.into(),
        "1".into(),
        changed,
    );
    assert!(matches!(refused, Err(SignError::Refused { .. })));
}

//! Signing vault requests with a real session: the one-transaction creation, a Safe
//! transaction, and the password-only rule for admin changes.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

mod common;
mod keys_support;
mod policy_support;

use alloy_primitives::{Address, U256};
use keys_support::{PASSWORD, PresenceDevice, TestHardware, entropy};
use policy_support::{NOW, anchor, context};
use vigil_core::keys::{Confirmation, DEVICE_FLOOR, Session, provision, unlock};
use vigil_core::policy::{
    PolicyOutcome, PrepareInputs, SignContext, SignError, SignRequest, Signer, VaultRef, VaultRole,
    prepare,
};
use vigil_core::signing::{PolicyGate, SignFailure};
use vigil_core::vault::{
    SafeSignature, SafeTx, VaultParams, replace_guardian_request, safe_exec_call, safe_tx_hash,
    setup_safe_tx, vault_plan,
};
use zeroize::Zeroizing;

const SIGNER: Signer = Signer::Derived { index: 0 };
const GUARDIAN: Address = alloy_primitives::address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const NEW_GUARDIAN: Address =
    alloy_primitives::address!("3C44CdDdB6a900fa2b585dd299e03d12FA4293BC");

struct Fixture {
    hardware: TestHardware,
    session: Session,
    device: PresenceDevice,
}

fn fixture() -> Fixture {
    let hardware = TestHardware::android();
    let device = PresenceDevice::new(1);
    let other = PresenceDevice::new(2);
    let provisioned = provision(
        &entropy(),
        PASSWORD,
        &DEVICE_FLOOR,
        Some(&device.public()),
        Some(&other.public()),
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
    Fixture {
        hardware,
        session,
        device,
    }
}

fn owner(f: &Fixture) -> Address {
    f.session.address(0).unwrap().parse().unwrap()
}

fn params(owner: Address) -> VaultParams {
    VaultParams {
        chain_id: 84_532,
        owner,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt: vec![5; 32],
    }
}

fn password() -> Confirmation {
    Confirmation::Password {
        password: Zeroizing::new(PASSWORD.to_vec()),
    }
}

/// The phone holds the vault it owns, which the policy requires for a core-built change.
fn held_vault(me: Address) -> SignContext {
    let c = vault_plan(&params(me)).unwrap().config;
    SignContext {
        vaults: vec![VaultRef {
            role: VaultRole::Owner,
            chain_id: c.chain_id,
            safe: c.safe,
            delay: c.delay,
            canceller: c.canceller,
            guardian: c.guardian,
            owner: c.owner,
        }],
        ..context()
    }
}

fn sign(
    f: &Fixture,
    request: &SignRequest,
    confirmation: impl FnOnce(&[u8; 32]) -> Confirmation,
) -> Result<Vec<u8>, SignFailure<SignError>> {
    let ctx = held_vault(owner(f));
    let anchor = anchor();
    let from = owner(f);
    let prepared = prepare(&PrepareInputs {
        request,
        verdicts: &[],
        context: &ctx,
        from,
        anchor: &anchor,
        now: NOW,
    })
    .unwrap();
    let gate = PolicyGate {
        verdicts: &[],
        context: &ctx,
        anchor: &anchor,
        now: NOW,
        confirmed: &prepared.confirm_digest,
    };
    f.session.sign(
        request,
        &gate,
        &prepared.confirm_digest,
        &confirmation(&prepared.confirm_digest),
        &f.hardware,
    )
}

fn create(owner: Address) -> SignRequest {
    SignRequest::VaultCreate {
        signer: SIGNER,
        params: params(owner),
        nonce: 0,
        max_fee_per_gas: U256::from(2_000_000_000_u64),
        max_priority_fee_per_gas: U256::from(1_000_000_u64),
    }
}

#[test]
fn the_creation_embeds_the_owners_signature_over_the_setup_transaction() {
    let f = fixture();
    let me = owner(&f);
    let signed = sign(&f, &create(me), |_| password()).unwrap();
    assert_eq!(signed[0], 0x02);
    // Some 65 bytes of the batch are a signature of the owner over the nonce-0 hash; the Safe
    // would accept it.
    let plan = vault_plan(&params(me)).unwrap();
    let setup = setup_safe_tx(&plan);
    let found = signed.windows(65).any(|w| {
        let mut signature = [0u8; 65];
        signature.copy_from_slice(w);
        matches!(signature[64], 27 | 28)
            && safe_exec_call(
                &setup,
                &[me],
                1,
                &[SafeSignature {
                    signer: me,
                    signature,
                }],
            )
            .is_ok()
    });
    assert!(found);
}

#[test]
fn the_creation_is_signed_only_by_the_owner_it_names() {
    let f = fixture();
    let request = create(GUARDIAN);
    let ctx = context();
    let anchor = anchor();
    let error = prepare(&PrepareInputs {
        request: &request,
        verdicts: &[],
        context: &ctx,
        from: owner(&f),
        anchor: &anchor,
        now: NOW,
    })
    .unwrap_err();
    assert!(matches!(error, SignError::Refused { .. }));
    // Even a made-up confirmation cannot get it signed.
    let gate = PolicyGate {
        verdicts: &[],
        context: &ctx,
        anchor: &anchor,
        now: NOW,
        confirmed: &[0; 32],
    };
    let result = f
        .session
        .sign(&request, &gate, &[0; 32], &password(), &f.hardware);
    assert!(matches!(
        result,
        Err(SignFailure::Denied(SignError::Refused { .. }))
    ));
}

#[test]
fn a_safe_transaction_is_signed_over_its_hash() {
    let f = fixture();
    let me = owner(&f);
    let plan = vault_plan(&params(me)).unwrap();
    let tx = SafeTx {
        chain_id: 84_532,
        safe: plan.config.safe,
        to: GUARDIAN,
        value: U256::from(1_000),
        data: Vec::new(),
        operation: vigil_core::vault::Operation::Call,
        nonce: U256::from(3),
    };
    let request = SignRequest::SafeTx {
        signer: SIGNER,
        tx: tx.clone(),
        ticket: None,
    };
    let signature = sign(&f, &request, |_| password()).unwrap();
    assert_eq!(signature.len(), 65);
    let mut bytes = [0u8; 65];
    bytes.copy_from_slice(&signature);
    safe_exec_call(
        &tx,
        &[me],
        1,
        &[SafeSignature {
            signer: me,
            signature: bytes,
        }],
    )
    .unwrap();
    assert_ne!(
        safe_tx_hash(&tx),
        safe_tx_hash(&SafeTx {
            nonce: U256::from(4),
            ..tx
        })
    );
}

#[test]
fn an_admin_change_needs_the_password_not_just_presence() {
    let f = fixture();
    let me = owner(&f);
    let c = vault_plan(&params(me)).unwrap().config;
    let result = replace_guardian_request(
        &c,
        &[GUARDIAN, me],
        &[c.canceller, c.delay],
        NEW_GUARDIAN,
        U256::ZERO,
    )
    .unwrap();
    let request = SignRequest::SafeTx {
        signer: SIGNER,
        tx: result.tx,
        ticket: Some(result.ticket),
    };
    let ctx = held_vault(me);
    let anchor = anchor();
    let prepared = prepare(&PrepareInputs {
        request: &request,
        verdicts: &[],
        context: &ctx,
        from: me,
        anchor: &anchor,
        now: NOW,
    })
    .unwrap();
    assert!(matches!(prepared.outcome, PolicyOutcome::Guarded { .. }));

    let presence = sign(&f, &request, |digest| Confirmation::Presence {
        signature: f.device.confirm(digest),
    });
    assert!(matches!(presence, Err(SignFailure::ConfirmationInvalid)));
    f.hardware.reset();
    assert_eq!(sign(&f, &request, |_| password()).unwrap().len(), 65);
}

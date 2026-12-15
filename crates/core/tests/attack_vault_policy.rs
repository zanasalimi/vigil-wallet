//! Attacks on the vault signing rules that the policy lets through today.
//!
//! The Delay module is the vault's lock. Whoever owns it, or whatever it targets, decides whether
//! the cooldown means anything, so every call that changes it must be as hard to sign as an owner
//! change on the Safe. And a queued Delay item runs later with the Safe's authority, so the rules
//! for Safe transactions apply to it at the moment it is queued, not only once it is in the queue.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

mod common;
mod policy_support;

use alloy_primitives::{Address, U256, address, keccak256};
use policy_support::{anchor, context};
use vigil_core::policy::{
    PolicyOutcome, PrepareInputs, Prepared, ReasonCode, SignContext, SignError, SignRequest,
    Signer, VaultRef, VaultRole, prepare,
};
use vigil_core::vault::{
    AdminTicket, MultiSendCall, Operation, SafeTx, VaultConfig, VaultParams, batch_tx,
    replace_guardian_request, vault_plan,
};

const OWNER: Address = address!("f39Fd6e51aad88F6F4ce6aB8827279cffFb92266");
const GUARDIAN: Address = address!("70997970C51812dc3A010C7d01b50e0d17dc79C8");
const ATTACKER: Address = address!("90F79bf6EB2c4f870365E785982E1f101E93b906");
const SIGNER: Signer = Signer::Derived { index: 0 };
const NOW: u64 = 1_796_688_000;
const CHAIN: u64 = 84_532;

fn config() -> VaultConfig {
    vault_plan(&VaultParams {
        chain_id: CHAIN,
        owner: OWNER,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt: vec![1; 32],
    })
    .unwrap()
    .config
}

fn vault_context() -> SignContext {
    let c = config();
    SignContext {
        vaults: vec![VaultRef {
            role: VaultRole::Owner,
            chain_id: CHAIN,
            safe: c.safe,
            delay: c.delay,
            canceller: c.canceller,
            guardian: c.guardian,
            owner: c.owner,
        }],
        ..context()
    }
}

fn run_in(request: &SignRequest, from: Address, context: &SignContext) -> Prepared {
    prepare(&PrepareInputs {
        request,
        verdicts: &[],
        context,
        from,
        anchor: &anchor(),
        now: NOW,
    })
    .unwrap()
}

fn sel(signature: &str) -> Vec<u8> {
    keccak256(signature)[..4].to_vec()
}

fn word(a: Address) -> Vec<u8> {
    a.into_word().to_vec()
}

fn reasons(outcome: &PolicyOutcome) -> Vec<ReasonCode> {
    match outcome {
        PolicyOutcome::Allowed => Vec::new(),
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn safe_request(tx: SafeTx, ticket: Option<AdminTicket>) -> SignRequest {
    SignRequest::SafeTx {
        signer: SIGNER,
        tx,
        ticket,
    }
}

fn to_delay(data: Vec<u8>) -> SafeTx {
    let c = config();
    SafeTx {
        chain_id: CHAIN,
        safe: c.safe,
        to: c.delay,
        value: U256::ZERO,
        data,
        operation: Operation::Call,
        nonce: U256::from(3),
    }
}

/// Zodiac Delay 1.0.1 setters that are not the cooldown or expiration. Each one, signed by both
/// phones, hands the lock to someone else: a new Delay owner can set the cooldown to zero and
/// enable itself as a module; a new target or avatar makes queued items and cancels act on a
/// contract the attacker controls.
fn delay_takeovers() -> Vec<(&'static str, Vec<u8>)> {
    vec![
        (
            "transferOwnership",
            [sel("transferOwnership(address)"), word(ATTACKER)].concat(),
        ),
        (
            "setTarget",
            [sel("setTarget(address)"), word(ATTACKER)].concat(),
        ),
        (
            "setAvatar",
            [sel("setAvatar(address)"), word(ATTACKER)].concat(),
        ),
        ("renounceOwnership", sel("renounceOwnership()")),
    ]
}

#[test]
fn a_safe_transaction_that_hands_the_delay_to_someone_else_is_blocked() {
    for (name, data) in delay_takeovers() {
        let prepared = run_in(&safe_request(to_delay(data), None), OWNER, &vault_context());
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{name}: {:?}",
            prepared.outcome
        );
        let found = reasons(&prepared.outcome);
        assert!(
            found.contains(&ReasonCode::DelayConfigChange)
                || found.contains(&ReasonCode::SafeAdminCall),
            "{name}: {found:?}"
        );
    }
}

#[test]
fn a_batch_that_hands_the_delay_to_someone_else_is_blocked() {
    let c = config();
    for (name, data) in delay_takeovers() {
        let tx = batch_tx(
            CHAIN,
            c.safe,
            U256::from(3),
            &[MultiSendCall {
                to: c.delay,
                value: U256::ZERO,
                data,
            }],
        );
        let prepared = run_in(&safe_request(tx, None), OWNER, &vault_context());
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{name}: {:?}",
            prepared.outcome
        );
    }
}

/// `execTransactionFromModule(to, value, data, operation)` on the Delay, sent by the owner
/// account: this is how a withdrawal is queued.
fn queue_tx(to: Address, data: &[u8], operation: u8) -> SignRequest {
    let c = config();
    let call = [
        sel("execTransactionFromModule(address,uint256,bytes,uint8)"),
        word(to),
        U256::ZERO.to_be_bytes::<32>().to_vec(),
        U256::from(128).to_be_bytes::<32>().to_vec(),
        U256::from(operation).to_be_bytes::<32>().to_vec(),
        common::abi_bytes(data),
    ]
    .concat();
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(c.delay), 0u64, &call, 200_000, 3_000_000_000u64),
    }
}

#[test]
fn queueing_a_delegate_call_in_the_delay_is_refused() {
    // Once the cooldown passes anyone can execute it, and the Safe then runs the attacker's code
    // with its full authority. The rules table refuses a delegate call in a queued item.
    let request = queue_tx(ATTACKER, &[0xde, 0xad, 0xbe, 0xef], 1);
    let prepared = run_in(&request, OWNER, &vault_context());
    assert!(
        reasons(&prepared.outcome).contains(&ReasonCode::SafeDelegatecall),
        "{:?}",
        prepared.outcome
    );
    assert!(matches!(
        prepared.authorise(&prepared.confirm_digest),
        Err(SignError::Refused { .. })
    ));
}

#[test]
fn queueing_an_admin_call_on_the_vault_itself_is_red() {
    // Admin through the module path: after the cooldown the Safe enables the attacker's module.
    let c = config();
    let enable = [sel("enableModule(address)"), word(ATTACKER)].concat();
    for target in [c.safe, c.delay] {
        let prepared = run_in(&queue_tx(target, &enable, 0), OWNER, &vault_context());
        let found = reasons(&prepared.outcome);
        assert!(
            found.contains(&ReasonCode::SafeAdminCall)
                || found.contains(&ReasonCode::DelayConfigChange),
            "{target}: {:?}",
            prepared.outcome
        );
        assert!(
            matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
            "{target}: {:?}",
            prepared.outcome
        );
    }
}

#[test]
fn a_replacement_ticket_cannot_swap_out_the_signing_owner() {
    // The ticket is minted from a configuration the app supplies. With the owner and guardian
    // swapped, the "replace guardian" transaction removes the owner phone that signs it and
    // installs the attacker, and the policy still calls it a guardian replacement.
    let c = config();
    let swapped = VaultConfig {
        owner: GUARDIAN,
        guardian: OWNER,
        ..c.clone()
    };
    let built = replace_guardian_request(
        &swapped,
        &[GUARDIAN, OWNER],
        &[c.canceller, c.delay],
        ATTACKER,
        U256::from(3),
    )
    .unwrap();
    let prepared = run_in(
        &safe_request(built.tx, Some(built.ticket)),
        OWNER,
        &vault_context(),
    );
    assert!(
        matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
        "the owner phone signs its own removal: {:?}",
        prepared.outcome
    );
}

#[test]
fn a_replacement_ticket_for_a_vault_this_phone_does_not_hold_is_blocked() {
    // A ticket for a Safe outside the paired vault list is not this phone's vault's change.
    let c = config();
    let other = vault_plan(&VaultParams {
        chain_id: CHAIN,
        owner: OWNER,
        guardian: GUARDIAN,
        cooldown_secs: 86_400,
        salt: vec![2; 32],
    })
    .unwrap()
    .config;
    assert_ne!(other.safe, c.safe);
    let built = replace_guardian_request(
        &other,
        &[GUARDIAN, OWNER],
        &[other.canceller, other.delay],
        ATTACKER,
        U256::from(0),
    )
    .unwrap();
    let prepared = run_in(
        &safe_request(built.tx, Some(built.ticket)),
        OWNER,
        &vault_context(),
    );
    assert!(
        matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
        "{:?}",
        prepared.outcome
    );
}

#[test]
fn the_owner_account_approving_a_safe_hash_directly_is_red() {
    // `approveHash` from an owner counts as that owner's signature on any Safe transaction with
    // that hash, so a dapp that gets this one call signed has the owner's half of an instant
    // release or an owner swap without the Safe transaction ever being decoded.
    let c = config();
    let data = [sel("approveHash(bytes32)"), vec![0x42; 32]].concat();
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(c.safe), 0u64, &data, 80_000, 3_000_000_000u64),
    };
    let prepared = run_in(&request, OWNER, &vault_context());
    assert!(
        matches!(prepared.outcome, PolicyOutcome::Blocked { .. }),
        "{:?}",
        prepared.outcome
    );
}

#[test]
fn a_batch_entry_addressed_to_zero_is_a_call_to_the_safe_itself() {
    // MultiSendCallOnly 1.4.1 replaces a zero `to` with its own address, and under a delegate
    // call that is the Safe. Any self call the decoder does not know is an admin call; the same
    // call with `to` left at zero must not pass as a transfer to nobody.
    let c = config();
    let tx = batch_tx(
        CHAIN,
        c.safe,
        U256::from(3),
        &[MultiSendCall {
            to: Address::ZERO,
            value: U256::ZERO,
            data: vec![0xde, 0xad, 0xbe, 0xef],
        }],
    );
    let prepared = run_in(&safe_request(tx, None), OWNER, &vault_context());
    assert!(
        reasons(&prepared.outcome).contains(&ReasonCode::SafeAdminCall),
        "{:?}",
        prepared.outcome
    );
}

#[test]
fn approving_a_hash_on_a_safe_this_phone_does_not_hold_is_red() {
    // After a restore the vault is not pinned yet, but `approveHash` is still the owner's
    // signature on whatever hash it names, so it is blocked whatever the target is.
    let c = config();
    let data = [sel("approveHash(bytes32)"), vec![0x42; 32]].concat();
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(c.safe), 0u64, &data, 80_000, 3_000_000_000u64),
    };
    let prepared = run_in(&request, OWNER, &context());
    assert!(
        matches!(&prepared.outcome, PolicyOutcome::Blocked { reasons } if reasons.contains(&ReasonCode::SafeAdminCall)),
        "{:?}",
        prepared.outcome
    );
}

#[test]
fn a_send_to_the_vault_address_on_another_chain_is_red() {
    // The vault exists only on the chain it was created on. The same address elsewhere has no
    // code, so funds sent there land in a Safe that does not exist and need a counterfactual
    // deployment to recover. The reason code for this exists; no path raises it.
    let c = config();
    let other_chain = 11_155_111;
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: other_chain,
        tx: common::eip1559_tx(
            other_chain,
            Some(c.safe),
            1_000_000_000_000_000u64,
            &[],
            21_000,
            3_000_000_000u64,
        ),
    };
    let prepared = run_in(&request, OWNER, &vault_context());
    assert!(
        reasons(&prepared.outcome).contains(&ReasonCode::VaultWrongChain),
        "{:?}",
        prepared.outcome
    );
}

#[test]
fn a_safe_transaction_for_a_safe_this_phone_does_not_hold_is_refused() {
    // Without the pin the core cannot tell a Delay takeover from a transfer, so it signs
    // nothing for that Safe instead of grading it as an ordinary move.
    let takeover = delay_takeovers().remove(0).1;
    let outcome = run_in(&safe_request(to_delay(takeover), None), OWNER, &context()).outcome;
    assert!(
        matches!(&outcome, PolicyOutcome::Blocked { reasons } if reasons.contains(&ReasonCode::SafeNotPaired)),
        "{outcome:?}"
    );
}

#[test]
fn a_plain_deposit_to_the_users_own_vault_is_not_an_admin_call() {
    // Value with no data is the Safe's `receive`: it only adds funds. Calling it red would teach
    // the user to push through red on the very first thing they do with a new vault.
    let c = config();
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(c.safe),
            1_000_000_000_000_000u64,
            &[],
            21_000,
            3_000_000_000u64,
        ),
    };
    let prepared = run_in(&request, OWNER, &vault_context());
    assert!(
        !reasons(&prepared.outcome).contains(&ReasonCode::SafeAdminCall),
        "{:?}",
        prepared.outcome
    );
    // The same call with data is still an admin call.
    let with_data = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(c.safe),
            1u64,
            &[0xde, 0xad],
            50_000,
            3_000_000_000u64,
        ),
    };
    let prepared = run_in(&with_data, OWNER, &vault_context());
    assert!(reasons(&prepared.outcome).contains(&ReasonCode::SafeAdminCall));
}

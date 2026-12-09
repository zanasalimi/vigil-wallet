//! The calldata the Foundry vault tests replay against the real Safe, Delay and factories.
//!
//! The vault code is built here, by the same functions the app calls, so the tests send the app's
//! bytes and not a Solidity re-implementation of them. This test writes the file when
//! `VIGIL_WRITE_FORK_FIXTURES` is set (`just fork-fixtures`) and otherwise fails if the committed
//! file differs from what the core produces now.
//!
//! The keys are the repeating-byte test keys; nothing here is a secret.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

mod common;
mod policy_support;

use std::path::PathBuf;

use alloy_primitives::{Address, B256, U256, hex, keccak256};
use k256::ecdsa::SigningKey;
use policy_support::{anchor, context};
use serde_json::{Value, json};
use vigil_core::policy::{
    PolicyOutcome, PrepareInputs, SignContext, SignRequest, Signer, VaultRef, prepare,
};
use vigil_core::vault::{
    self, ChainCall, DelayItem, DelayState, MultiSendCall, Operation, ReplaceGuardian,
    SafeSignature, SafeTx, VaultConfig, VaultParams, batch_tx,
};

const CHAIN: u64 = vault::BASE_SEPOLIA;
const NOW: u64 = 1_796_688_000;
const ETHER: u64 = 1_000_000_000_000_000_000;

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32].into()).unwrap()
}

fn address_of(key: &SigningKey) -> Address {
    let point = key.verifying_key().to_sec1_point(false);
    Address::from_slice(&keccak256(&point.as_bytes()[1..])[12..])
}

fn sign(key: &SigningKey, hash: B256) -> SafeSignature {
    let (signature, recovery) = key.sign_prehash_recoverable(hash.as_slice());
    let mut bytes = [0u8; 65];
    bytes[..64].copy_from_slice(&signature.to_bytes());
    bytes[64] = 27 + recovery.to_byte();
    SafeSignature {
        signer: address_of(key),
        signature: bytes,
    }
}

fn h(bytes: impl AsRef<[u8]>) -> String {
    hex::encode_prefixed(bytes)
}

fn call_json(from: Address, call: &ChainCall) -> Value {
    json!({
        "from": from.to_string(),
        "to": call.to.to_string(),
        "value": call.value.to_string(),
        "data": h(&call.data),
    })
}

fn tx_json(tx: &SafeTx) -> Value {
    json!({
        "to": tx.to.to_string(),
        "value": tx.value.to_string(),
        "data": h(&tx.data),
        "operation": u8::from(tx.operation == Operation::DelegateCall),
        "nonce": tx.nonce.to_string(),
        "hash": h(vault::safe_tx_hash(tx)),
    })
}

/// The transaction and the `execTransaction` call that carries both phones' signatures.
fn signed_json(tx: &SafeTx, owners: &[Address], keys: &[&SigningKey]) -> Value {
    let hash = vault::safe_tx_hash(tx);
    let signatures: Vec<SafeSignature> = keys.iter().map(|k| sign(k, hash)).collect();
    let exec = vault::safe_exec_call(tx, owners, 2, &signatures).unwrap();
    let mut out = tx_json(tx);
    out["exec"] = call_json(Address::repeat_byte(0xee), &exec);
    out
}

fn item(to: Address, value: u64) -> DelayItem {
    DelayItem {
        to,
        value: U256::from(value),
        data: Vec::new(),
        operation: Operation::Call,
    }
}

fn state(tx_nonce: u64, queue_nonce: u64, config: &VaultConfig) -> DelayState {
    DelayState {
        tx_nonce: U256::from(tx_nonce),
        queue_nonce: U256::from(queue_nonce),
        cooldown: u64::from(config.cooldown_secs),
        expiration: u64::from(config.expiration_secs),
        head_timestamp: 0,
    }
}

fn params(owner: Address, guardian: Address, cooldown_secs: u32, seed: u8) -> VaultParams {
    VaultParams {
        chain_id: CHAIN,
        owner,
        guardian,
        cooldown_secs,
        salt: vec![seed; 32],
    }
}

fn vault_json(owner: &SigningKey, guardian: Address, cooldown_secs: u32, seed: u8) -> Value {
    let params = params(address_of(owner), guardian, cooldown_secs, seed);
    let plan = vault::vault_plan(&params).unwrap();
    let c = &plan.config;
    let setup_tx = vault::setup_safe_tx(&plan);
    let signature = sign(owner, vault::safe_tx_hash(&setup_tx)).signature;
    let batch = vault::setup_batch(&plan, &params.salt, &signature).unwrap();
    let reads: Vec<Value> = vault::vault_read_calls(c)
        .iter()
        .map(|r| json!({ "to": r.to.to_string(), "data": h(&r.data) }))
        .collect();
    json!({
        "cooldown_secs": cooldown_secs,
        "expiration_secs": c.expiration_secs,
        "salt": h(&params.salt),
        "safe": c.safe.to_string(),
        "delay": c.delay.to_string(),
        "canceller": c.canceller.to_string(),
        "canceller_runtime": h(vault::expected_canceller_code(c.safe, c.delay, c.guardian)),
        "gas_limit": plan.gas_limit,
        "gas_reserve": plan.gas_reserve.to_string(),
        "setup": call_json(address_of(owner), &batch),
        "read_calls": reads,
    })
}

/// Splits a `multiSend(bytes)` call back into its calls, so a test can add one to a batch.
fn unpack(data: &[u8]) -> Vec<MultiSendCall> {
    let length = usize::try_from(U256::from_be_slice(&data[36..68])).unwrap();
    let packed = &data[68..68 + length];
    let mut calls = Vec::new();
    let mut at = 0;
    while at < packed.len() {
        assert_eq!(packed[at], 0, "batches only make plain calls");
        let to = Address::from_slice(&packed[at + 1..at + 21]);
        let value = U256::from_be_slice(&packed[at + 21..at + 53]);
        let size = usize::try_from(U256::from_be_slice(&packed[at + 53..at + 85])).unwrap();
        let data = packed[at + 85..at + 85 + size].to_vec();
        calls.push(MultiSendCall { to, value, data });
        at += 85 + size;
    }
    calls
}

fn selector(signature: &str) -> Vec<u8> {
    keccak256(signature)[..4].to_vec()
}

fn word(value: U256) -> Vec<u8> {
    value.to_be_bytes::<32>().to_vec()
}

fn verdict(outcome: &PolicyOutcome) -> Value {
    let (kind, reasons) = match outcome {
        PolicyOutcome::Allowed => ("allowed", Vec::new()),
        PolicyOutcome::Caution { reasons } => ("caution", reasons.clone()),
        PolicyOutcome::Blocked { reasons } => ("blocked", reasons.clone()),
        PolicyOutcome::Guarded { reasons } => ("guarded", reasons.clone()),
    };
    let names: Vec<&str> = reasons.iter().map(|r| r.as_str()).collect();
    json!({ "outcome": kind, "reasons": names })
}

/// The policy's answer for a Safe transaction that arrives with `built`'s ticket.
fn core_verdict(config: &VaultConfig, tx: &SafeTx, built: &ReplaceGuardian) -> Value {
    let vault = VaultRef {
        chain_id: CHAIN,
        safe: config.safe,
        delay: config.delay,
        canceller: config.canceller,
        guardian: config.guardian,
        owner: config.owner,
    };
    let context = SignContext {
        vaults: vec![vault],
        ..context()
    };
    let request = SignRequest::SafeTx {
        signer: Signer::Derived { index: 0 },
        tx: tx.clone(),
        ticket: Some(built.ticket.clone()),
    };
    let prepared = prepare(&PrepareInputs {
        request: &request,
        verdicts: &[],
        context: &context,
        from: config.owner,
        anchor: &anchor(),
        now: NOW,
    })
    .unwrap();
    let mut out = verdict(&prepared.outcome);
    out["authorised_by_ticket"] = json!(built.ticket.authorises(tx));
    out["signable"] = json!(prepared.authorise(&prepared.confirm_digest).is_ok());
    out
}

/// Everything the vault does after its creation, in the order the Foundry test runs it.
fn lifecycle(
    owner: &SigningKey,
    guardian: &SigningKey,
    next_guardian: Address,
    recipient: Address,
    attacker: Address,
    (cooldown_secs, seed): (u32, u8),
) -> Value {
    let (owner_at, guardian_at) = (address_of(owner), address_of(guardian));
    let c = vault::vault_plan(&params(owner_at, guardian_at, cooldown_secs, seed))
        .unwrap()
        .config;
    // After the setup the Safe has run one transaction, so the next one is nonce 1.
    // The Safe lists owners and modules newest first.
    let owners = [guardian_at, owner_at];
    let modules = [c.canceller, c.delay];

    let queue = |value| vault::delay_queue_call(&c, &item(recipient, value)).unwrap();
    let execute = |value| vault::delay_execute_call(&c, &item(recipient, value)).unwrap();

    let cancel = vault::guardian_cancel_call(&c, &state(0, 1, &c), U256::from(1)).unwrap();

    let release = vault::delay_release_request(
        &c,
        &state(2, 3, &c),
        U256::from(1),
        &item(recipient, ETHER / 2),
    )
    .unwrap();

    let replacement =
        vault::replace_guardian_request(&c, &owners, &modules, next_guardian, U256::from(2))
            .unwrap();
    let after = &replacement.config;
    let replaced = vault::guardian_cancel_call(after, &state(3, 4, after), U256::from(4)).unwrap();
    let stale = vault::guardian_cancel_call(&c, &state(3, 4, &c), U256::from(4)).unwrap();

    // The same replacement with one more call at its end. Each of these succeeds on the chain
    // when both phones sign it; the core must refuse to show it for signing.
    let extras = [
        (
            "add_owner",
            selector("addOwnerWithThreshold(address,uint256)"),
            vec![
                word(U256::from_be_bytes(attacker.into_word().0)),
                word(U256::from(2)),
            ],
        ),
        (
            "change_threshold",
            selector("changeThreshold(uint256)"),
            vec![word(U256::ONE)],
        ),
        (
            "enable_module",
            selector("enableModule(address)"),
            vec![word(U256::from_be_bytes(attacker.into_word().0))],
        ),
    ];
    let attacks: Vec<Value> = extras
        .iter()
        .map(|(name, sel, args)| {
            let mut calls = unpack(&replacement.tx.data);
            calls.push(MultiSendCall {
                to: c.safe,
                value: U256::ZERO,
                data: [sel.clone(), args.concat()].concat(),
            });
            let evil = batch_tx(CHAIN, c.safe, replacement.tx.nonce, &calls);
            let mut out = signed_json(&evil, &[owner_at, guardian_at], &[owner, guardian]);
            out["name"] = json!(name);
            out["core"] = core_verdict(&c, &evil, &replacement);
            out
        })
        .collect();

    json!({
        "item_value": ETHER.to_string(),
        "release_value": (ETHER / 2).to_string(),
        "owners": [guardian_at.to_string(), owner_at.to_string()],
        "modules": [c.canceller.to_string(), c.delay.to_string()],
        "queue_a": call_json(owner_at, &queue(ETHER)),
        "skip_expired": call_json(
            Address::repeat_byte(0xee),
            &vault::delay_skip_expired_call(&c),
        ),
        "cancel_a": call_json(guardian_at, &cancel),
        "queue_b": call_json(owner_at, &queue(ETHER)),
        "execute_b": call_json(Address::repeat_byte(0xee), &execute(ETHER)),
        "queue_c": call_json(owner_at, &queue(ETHER / 2)),
        "release_c": signed_json(&release, &[owner_at, guardian_at], &[owner, guardian]),
        "replacement": {
            "new_guardian": next_guardian.to_string(),
            "new_canceller": after.canceller.to_string(),
            "new_canceller_runtime": h(vault::expected_canceller_code(after.safe, after.delay, after.guardian)),
            "read_calls": vault::vault_read_calls(after).iter()
                .map(|r| json!({ "to": r.to.to_string(), "data": h(&r.data) }))
                .collect::<Vec<_>>(),
            "tx": signed_json(&replacement.tx, &[owner_at, guardian_at], &[owner, guardian]),
        },
        "queue_d": call_json(owner_at, &queue(ETHER)),
        "cancel_d_new": call_json(next_guardian, &replaced),
        "cancel_d_old": call_json(guardian_at, &stale),
        "attacks": attacks,
    })
}

/// The pad vaults of the chain: where they land, the calls that deploy each one, and the Safe
/// transaction that hands it over to the burn address.
fn pads_json() -> Vec<Value> {
    vault::pad_vaults(CHAIN)
        .iter()
        .map(|pad| {
            let steps: Vec<Value> = pad
                .steps
                .iter()
                .map(|step| {
                    json!({
                        "to": step.to.to_string(),
                        "value": step.value.to_string(),
                        "data": h(&step.data),
                    })
                })
                .collect();
            json!({
                "safe": pad.safe.to_string(),
                "delay": pad.delay.to_string(),
                "steps": steps,
                "handover": tx_json(&pad.handover),
            })
        })
        .collect()
}

fn build() -> Value {
    let (owner, guardian, next, other, attacker) = (key(1), key(2), key(3), key(4), key(5));
    let pins = json!({
        "SAFE_SINGLETON": vault::SAFE_SINGLETON.to_string(),
        "SAFE_PROXY_FACTORY": vault::SAFE_PROXY_FACTORY.to_string(),
        "FALLBACK_HANDLER": vault::FALLBACK_HANDLER.to_string(),
        "MULTISEND_CALL_ONLY": vault::MULTISEND_CALL_ONLY.to_string(),
        "DELAY_MASTER_COPY": vault::DELAY_MASTER_COPY.to_string(),
        "MODULE_PROXY_FACTORY": vault::MODULE_PROXY_FACTORY.to_string(),
        "SINGLETON_FACTORY": vault::SINGLETON_FACTORY.to_string(),
        "MULTICALL3": vault::MULTICALL3.to_string(),
        "SAFE_PROXY_RUNTIME_HASH": h(vault::SAFE_PROXY_RUNTIME_HASH),
        "SAFE_PROXY_CREATION_CODE_HASH": h(keccak256(&*vault::SAFE_PROXY_CREATION_CODE)),
        "DELAY_EXPIRATION_SECS": vault::DELAY_EXPIRATION_SECS,
        "CANCEL_GAS_LIMIT": vault::chain_pins(CHAIN).unwrap().cancel_gas_limit,
    });
    let vaults: Vec<Value> = [(86_400, 1), (172_800, 2)]
        .into_iter()
        .map(|(cooldown_secs, seed)| {
            let mut vault = vault_json(&owner, address_of(&guardian), cooldown_secs, seed);
            vault["lifecycle"] = lifecycle(
                &owner,
                &guardian,
                address_of(&next),
                address_of(&other),
                address_of(&attacker),
                (cooldown_secs, seed),
            );
            vault
        })
        .collect();
    json!({
        "chain_id": CHAIN,
        "pins": pins,
        "accounts": {
            "owner": address_of(&owner).to_string(),
            "guardian": address_of(&guardian).to_string(),
            "next_guardian": address_of(&next).to_string(),
            "stranger": address_of(&other).to_string(),
            "attacker": address_of(&attacker).to_string(),
        },
        "pad_owner": vault::PAD_OWNER.to_string(),
        "pad_deployer": vault::PAD_DEPLOYER.to_string(),
        "pads": pads_json(),
        "vaults": vaults,
    })
}

fn fixture_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../contracts/fixtures/vault-lifecycle.json")
}

/// A guardian replacement mixes fresh random bytes into the new canceller's salt, so every build
/// of it differs. What depends on it is left out of the comparison; the Foundry tests run the
/// committed copy on the real contracts, and the test below checks the core's verdict on a fresh
/// one.
fn without_random_parts(mut fixture: Value) -> Value {
    for vault in fixture["vaults"].as_array_mut().unwrap() {
        let lifecycle = vault["lifecycle"].as_object_mut().unwrap();
        for key in ["replacement", "attacks", "cancel_d_new"] {
            lifecycle.remove(key);
        }
    }
    fixture
}

#[test]
fn the_committed_fixture_is_what_the_core_produces() {
    let fresh = build();
    let path = fixture_path();
    if std::env::var_os("VIGIL_WRITE_FORK_FIXTURES").is_some() {
        let text = format!(
            "{}
",
            serde_json::to_string_pretty(&fresh).unwrap()
        );
        std::fs::write(&path, text).unwrap();
        return;
    }
    let committed: Value =
        serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_default())
            .unwrap_or(Value::Null);
    assert!(
        without_random_parts(committed) == without_random_parts(fresh),
        "contracts/fixtures/vault-lifecycle.json is stale: run `just fork-fixtures`"
    );
}

#[test]
fn the_core_refuses_every_extra_call_added_to_a_guardian_replacement() {
    let fixture = build();
    for attack in fixture["vaults"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|v| v["lifecycle"]["attacks"].as_array().unwrap())
    {
        let core = &attack["core"];
        assert_eq!(core["authorised_by_ticket"], json!(false), "{attack}");
        assert_eq!(core["outcome"], json!("blocked"), "{attack}");
        assert_eq!(core["signable"], json!(false), "{attack}");
    }
}

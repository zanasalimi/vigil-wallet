//! The core's on-chain check, run on what the real Safe, Delay and canceller return.
//!
//! `forge test` creates each vault from the core's calldata and writes the answers to the reads
//! `vault_read_calls` lists, before and after a guardian replacement. This test feeds them to
//! `vault_verify`, so the verifier is shown to accept a real vault and to notice the change. It
//! needs those files, so it runs from `just contracts` and not in a plain `cargo test`.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use std::path::PathBuf;

use alloy_primitives::{Address, U256, hex, keccak256};
use k256::ecdsa::SigningKey;
use serde_json::Value;
use vigil_core::vault::{
    self, VaultConfig, VaultError, VaultField, VaultParams, VaultSnapshot, vault_verify,
};

fn address_of(seed: u8) -> Address {
    let key = SigningKey::from_bytes(&[seed; 32].into()).unwrap();
    let point = key.verifying_key().to_sec1_point(false);
    Address::from_slice(&keccak256(&point.as_bytes()[1..])[12..])
}

fn config(cooldown_secs: u32, seed: u8) -> VaultConfig {
    vault::vault_plan(&VaultParams {
        chain_id: vault::BASE_SEPOLIA,
        owner: address_of(1),
        guardian: address_of(2),
        cooldown_secs,
        salt: vec![seed; 32],
    })
    .unwrap()
    .config
}

/// The vault once the replacement in the fixture has run, built with the fixture's fixed bytes.
fn replaced(before: &VaultConfig) -> VaultConfig {
    vault::replace_guardian_request_with(
        before,
        &[before.guardian, before.owner],
        &[before.canceller, before.delay],
        address_of(3),
        U256::from(2),
        &[0x5a; 32],
    )
    .unwrap()
    .config
}

fn snapshot(name: &str) -> VaultSnapshot {
    // `just contracts` sets this to the directory forge wrote.
    let dir = PathBuf::from(std::env::var_os("VIGIL_FORK_SNAPSHOTS").unwrap());
    let text = std::fs::read_to_string(dir.join(format!("{name}.json"))).unwrap();
    let parsed: Value = serde_json::from_str(&text).unwrap();
    let results = parsed["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| hex::decode(r.as_str().unwrap()).unwrap())
        .collect();
    VaultSnapshot { results }
}

#[test]
#[ignore = "needs the snapshots `forge test` writes; `just contracts` runs it"]
fn the_verifier_accepts_a_real_vault_and_the_vault_after_a_replacement() {
    for (index, (cooldown, seed)) in [(86_400, 1), (172_800, 2)].into_iter().enumerate() {
        let before = config(cooldown, seed);
        let after = replaced(&before);
        assert_eq!(
            vault_verify(&before, &snapshot(&format!("setup-{index}"))),
            Ok(())
        );
        assert_eq!(
            vault_verify(&after, &snapshot(&format!("replaced-{index}"))),
            Ok(())
        );
    }
}

#[test]
#[ignore = "needs the snapshots `forge test` writes; `just contracts` runs it"]
fn the_verifier_sees_the_difference_a_replacement_makes() {
    let before = config(86_400, 1);
    let after = replaced(&before);
    assert_eq!(
        vault_verify(&before, &snapshot("replaced-0")),
        Err(VaultError::Mismatch {
            field: VaultField::Owners
        })
    );
    assert_eq!(
        vault_verify(&after, &snapshot("setup-0")),
        Err(VaultError::Mismatch {
            field: VaultField::Owners
        })
    );
}

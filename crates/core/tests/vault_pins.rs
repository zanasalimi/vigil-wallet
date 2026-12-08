//! The pinned deployments and the canceller bytecode agree with the documents they come from.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "tests assert by panicking"
)]

use std::collections::BTreeSet;
use std::path::PathBuf;

use alloy_primitives::{Address, keccak256};
use vigil_core::vault::{
    BASE, BASE_SEPOLIA, DELAY_MASTER_COPY, FALLBACK_HANDLER, MODULE_PROXY_FACTORY, MULTICALL3,
    MULTISEND_CALL_ONLY, SAFE_PROXY_FACTORY, SAFE_SINGLETON, SINGLETON_FACTORY, chain_pins,
    expected_canceller_code,
};

fn workspace_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

#[test]
fn pinned_addresses_are_the_decision_record_table() {
    let dir = workspace_root().join("docs/decisions");
    let record = std::fs::read_dir(dir)
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.path())
        .find(|p| p.to_string_lossy().ends_with("vault-architecture.md"))
        .unwrap();
    let text = std::fs::read_to_string(record).unwrap();
    let table: BTreeSet<Address> = text
        .lines()
        .filter(|line| line.starts_with('|') && line.contains("`0x"))
        .map(|line| {
            let start = line.find("`0x").unwrap() + 1;
            line[start..start + 42].parse::<Address>().unwrap()
        })
        .collect();
    let pinned: BTreeSet<Address> = [
        SAFE_SINGLETON,
        SAFE_PROXY_FACTORY,
        FALLBACK_HANDLER,
        MULTISEND_CALL_ONLY,
        DELAY_MASTER_COPY,
        MODULE_PROXY_FACTORY,
        SINGLETON_FACTORY,
        MULTICALL3,
    ]
    .into_iter()
    .collect();
    assert_eq!(table, pinned);
}

#[test]
fn the_pinned_chains_are_the_two_base_networks() {
    for chain in [BASE_SEPOLIA, BASE] {
        let pins = chain_pins(chain).unwrap();
        assert_eq!(pins.chain_id, chain);
        assert_eq!(pins.gas_reserve.to_string(), "500000000000000");
        assert!(pins.gas_limit > 0);
    }
    for chain in [0, 1, 10, 11_155_111, 42_161] {
        assert!(chain_pins(chain).is_none());
    }
}

#[test]
fn the_embedded_canceller_is_the_one_the_contract_package_built() {
    let lock: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(workspace_root().join("contracts/canceller.lock.json")).unwrap(),
    )
    .unwrap();
    // With all three immutables zero the expected code is the template itself.
    let template = expected_canceller_code(Address::ZERO, Address::ZERO, Address::ZERO);
    assert!(!template.is_empty());
    assert_eq!(
        format!("{:#x}", keccak256(&template)),
        lock["runtime_template_keccak256"].as_str().unwrap()
    );
    // Each immutable lands where the lock says, as the low 20 bytes of one word.
    for (name, mark) in [("safe", 0x11), ("delay", 0x22), ("guardian", 0x33)] {
        let marker = Address::repeat_byte(mark);
        let args = match name {
            "safe" => [marker, Address::ZERO, Address::ZERO],
            "delay" => [Address::ZERO, marker, Address::ZERO],
            _ => [Address::ZERO, Address::ZERO, marker],
        };
        let code = expected_canceller_code(args[0], args[1], args[2]);
        let spots = lock["immutables"][name].as_array().unwrap();
        assert_eq!(spots.len(), 1, "{name}");
        let at = usize::try_from(spots[0].as_u64().unwrap()).unwrap();
        assert_eq!(&code[at + 12..at + 32], marker.as_slice(), "{name}");
        let changed = code.iter().zip(&template).filter(|(a, b)| a != b).count();
        assert_eq!(changed, 20, "{name}");
    }
    let creation =
        std::fs::read_to_string(workspace_root().join("contracts/canceller.creation.hex")).unwrap();
    assert_eq!(
        format!(
            "{:#x}",
            keccak256(alloy_primitives::hex::decode(creation.trim()).unwrap())
        ),
        lock["creation_code_keccak256"].as_str().unwrap()
    );
}

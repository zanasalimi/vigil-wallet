//! What a contract sees of the block and of other accounts must be what the state source
//! recorded, or a simulation answers for a chain that does not exist.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test helpers fail the test by panicking"
)]

use alloy_primitives::{Address, B256, Bytes, address, b256, keccak256};
use serde_json::Value;
use vigil_simulator::{
    Config, Fixture, SimulationError, StateError, StateSource, Status, Transaction,
};

const READS_TIMESTAMP: &str = include_str!("fixtures/reads_timestamp.json");
const ETH_TRANSFER: &str = include_str!("fixtures/eth_transfer.json");
const CLOCK: Address = address!("000000000000000000000000000000000000c10c");
const OTHER: Address = address!("0000000000000000000000000000000000c0ffee");
const PREVRANDAO: B256 = b256!("6501a2526955cf6b9713854e4ec8d15c15bab47420a8b8aa30ab6fc16ab7dbba");
const PARENT_HASH: B256 = b256!("1111111111111111111111111111111111111111111111111111111111111111");

fn push(bytes: &[u8]) -> Vec<u8> {
    let mut code = vec![0x5f + u8::try_from(bytes.len()).unwrap()];
    code.extend_from_slice(bytes);
    code
}

/// `<read>; PUSH <expected>; EQ; ISZERO; PUSH1 <revert>; JUMPI` for each check, then STOP and
/// a block that reverts: the run succeeds only if every value is what was recorded.
fn all_equal(checks: &[Vec<u8>]) -> String {
    let checked: usize = checks.iter().map(|check| check.len() + 5).sum();
    // The STOP that ends a passing run comes first; the JUMPI target is the block after it.
    let revert_at = u8::try_from(checked + 1).unwrap();
    let mut code = Vec::new();
    for check in checks {
        code.extend_from_slice(check);
        code.extend([0x14, 0x15, 0x60, revert_at, 0x57]);
    }
    code.extend([0x00, 0x5b, 0x5f, 0x5f, 0xfd]);
    format!("0x{}", alloy_primitives::hex::encode(code))
}

fn read(opcode: &[u8], expected: &[u8]) -> Vec<u8> {
    [opcode, &push(expected)].concat()
}

fn run(doc: &Value) -> Status {
    let fixture = Fixture::from_json(&doc.to_string()).unwrap();
    vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default())
        .unwrap()
        .status
}

fn clock_runs(code: &str) -> Value {
    let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] = Value::from(code);
    doc["transaction"]["gas_limit"] = Value::from("0x30d40");
    doc
}

#[test]
fn a_contract_sees_the_block_the_source_recorded() {
    let mut doc = clock_runs("0x00");
    doc["block"]["blob_gasprice"] = Value::from("0x7");
    doc["block"]["excess_blob_gas"] = Value::from("0x9");
    let code = all_equal(&[
        read(&[0x43], &0x0140_6f40_u32.to_be_bytes()),
        read(&[0x42], &0x671d_b480_u32.to_be_bytes()),
        read(&[0x45], &0x0225_5100_u32.to_be_bytes()),
        read(&[0x44], PREVRANDAO.as_slice()),
        read(&[0x4a], &[7]),
    ]);
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] = Value::from(code);
    assert_eq!(run(&doc), Status::Success);

    // The check itself can fail, so a pass above means something.
    let wrong = all_equal(&[read(&[0x43], &[1])]);
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] = Value::from(wrong);
    assert!(matches!(run(&doc), Status::Reverted(_)));
}

#[test]
fn a_recorded_block_hash_and_a_recorded_code_hash_are_what_the_contract_reads() {
    let other_code = Bytes::from_static(&[0x60, 0x01, 0x00]);
    let mut doc = clock_runs("0x00");
    doc["block_hashes"]["0x1406f3f"] = Value::from(format!("{PARENT_HASH:#x}"));
    doc["accounts"][OTHER.to_string().to_lowercase()]["code"] =
        Value::from(format!("{other_code:#x}"));
    doc["accounts"][OTHER.to_string().to_lowercase()]["storage"] = serde_json::json!({
        "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc": "0x0",
    });
    let blockhash = [push(&[0x01, 0x40, 0x6f, 0x3f]), vec![0x40]].concat();
    let extcodehash = [push(&[0xc0, 0xff, 0xee]), vec![0x3f]].concat();
    let code = all_equal(&[
        read(&blockhash, PARENT_HASH.as_slice()),
        read(&extcodehash, keccak256(&other_code).as_slice()),
    ]);
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] = Value::from(code);
    assert_eq!(run(&doc), Status::Success);
}

#[test]
fn the_fixture_reports_its_own_chain_and_hashes() {
    let mut doc: Value = serde_json::from_str(ETH_TRANSFER).unwrap();
    doc["chain_id"] = Value::from("0x2105");
    doc["transaction"]["chain_id"] = Value::from("0x2105");
    doc["block_hashes"]["0x5"] = Value::from(format!("{PARENT_HASH:#x}"));
    let fixture = Fixture::from_json(&doc.to_string()).unwrap();
    assert_eq!(fixture.chain_id(), 0x2105);
    assert_eq!(fixture.block_hash(5), Ok(PARENT_HASH));
    assert_eq!(fixture.block_hash(6), Err(StateError::NotRecorded));
}

fn transfer_with(data_len: usize, gas_limit: u64) -> Transaction {
    let fixture = Fixture::from_json(ETH_TRANSFER).unwrap();
    let mut tx = fixture.transaction().clone();
    tx.data = Bytes::from(vec![0_u8; data_len]);
    tx.gas_limit = gas_limit;
    tx
}

#[test]
fn the_calldata_and_gas_limits_are_inclusive() {
    let fixture = Fixture::from_json(ETH_TRANSFER).unwrap();
    let config = Config {
        max_calldata_bytes: 16,
        max_gas: 60_000,
        ..Config::default()
    };
    let run = |tx: &Transaction| vigil_simulator::simulate(&fixture, tx, &config);
    assert!(run(&transfer_with(16, 60_000)).is_ok());
    assert!(matches!(
        run(&transfer_with(17, 60_000)),
        Err(SimulationError::CalldataTooLarge)
    ));
    assert!(matches!(
        run(&transfer_with(16, 60_001)),
        Err(SimulationError::GasLimitAboveCap)
    ));
}

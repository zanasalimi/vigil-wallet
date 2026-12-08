#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test helpers fail the test by panicking"
)]

use alloy_primitives::{Bytes, U256};
use proptest::prelude::*;
use proptest::test_runner::{Config as ProptestConfig, RngSeed};
use serde_json::Value;
use vigil_simulator::{Config, Fixture, simulate};

const ERC20_TRANSFER: &str = include_str!("fixtures/erc20_transfer.json");
const INFINITE_LOOP: &str = include_str!("fixtures/infinite_loop.json");
const LOOP: &str = "0x0000000000000000000000000000000000001007";

fn proptest_config() -> ProptestConfig {
    ProptestConfig {
        cases: 512,
        rng_seed: RngSeed::Fixed(0x0056_4947_494c),
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

fn limits() -> Config {
    Config {
        max_steps: 50_000,
        ..Config::default()
    }
}

fn with_loop_code(code: &[u8]) -> Fixture {
    let mut doc: Value = serde_json::from_str(INFINITE_LOOP).unwrap();
    doc["accounts"][LOOP]["code"] =
        Value::from(format!("0x{}", alloy_primitives::hex::encode(code)));
    Fixture::from_json(&doc.to_string()).unwrap()
}

proptest! {
    #![proptest_config(proptest_config())]

    #[test]
    fn arbitrary_calldata_never_panics(
        data in proptest::collection::vec(any::<u8>(), 0..1024),
        // Below the sender's balance, so the call executes instead of failing fee checks.
        value in 0u64..5_000_000_000_000_000_000,
    ) {
        let fixture = Fixture::from_json(ERC20_TRANSFER).unwrap();
        let mut tx = fixture.transaction().clone();
        tx.data = Bytes::from(data);
        tx.value = U256::from(value);
        let _ = simulate(&fixture, &tx, &limits());
    }

    #[test]
    fn arbitrary_contract_code_never_panics(
        code in proptest::collection::vec(any::<u8>(), 0..512),
        data in proptest::collection::vec(any::<u8>(), 0..256),
    ) {
        let fixture = with_loop_code(&code);
        let mut tx = fixture.transaction().clone();
        tx.data = Bytes::from(data);
        let _ = simulate(&fixture, &tx, &limits());
    }
}

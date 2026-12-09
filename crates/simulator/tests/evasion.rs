//! Opcodes whose value in a simulation differs from the value the chain will give, which a
//! contract can read to tell that it is being simulated.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test helpers fail the test by panicking"
)]

use alloy_primitives::{Address, address};
use serde_json::Value;
use vigil_simulator::{Config, Fixture, Status};

const READS_TIMESTAMP: &str = include_str!("fixtures/reads_timestamp.json");
const CLOCK: Address = address!("000000000000000000000000000000000000c10c");

fn with_code(code: &str) -> Fixture {
    let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] = Value::from(code);
    Fixture::from_json(&doc.to_string()).unwrap()
}

/// The simulation prices the transaction at the head's base fee with no tip, takes the base
/// fee of the head rather than of the block the transaction lands in, and fixes the blob base
/// fee at one wei. Each is a value the chain will not repeat, so a read of each is as telling
/// as a read of the block number.
#[test]
fn reads_of_the_fee_opcodes_are_reported() {
    for (name, code) in [
        ("GASPRICE", "0x3a5000"),
        ("BASEFEE", "0x485000"),
        ("BLOBBASEFEE", "0x4a5000"),
    ] {
        let fixture = with_code(code);
        let sim =
            vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap();
        assert_eq!(sim.status, Status::Success, "{name}");
        assert!(
            sim.env_reads.iter().any(|read| read.contract == CLOCK),
            "{name} was read and not reported"
        );
    }
}

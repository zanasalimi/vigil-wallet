//! Opcodes whose value in a simulation differs from the value the chain will give, which a
//! contract can read to tell that it is being simulated.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test helpers fail the test by panicking"
)]

use alloy_primitives::{Address, B256, U256, address};
use serde_json::Value;
use vigil_simulator::{AccessListItem, Config, EnvOpcode, Fixture, SimulationError, Status};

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

const ETH_TRANSFER: &str = include_str!("fixtures/eth_transfer.json");
const BASEFEE: u64 = 10_000_000_000;
const TIP: u64 = 2_000_000_000;

fn transfer() -> Fixture {
    Fixture::from_json(ETH_TRANSFER).unwrap()
}

/// What the sender pays per gas is the lesser of the cap and the base fee plus the tip, as on
/// chain. The fee shown must be the one charged.
#[test]
fn the_transaction_is_priced_with_its_own_fees() {
    let fixture = transfer();
    let mut tx = fixture.transaction().clone();
    tx.max_fee_per_gas = u128::from(BASEFEE + 5 * TIP);
    tx.max_priority_fee_per_gas = Some(u128::from(TIP));
    let sim = vigil_simulator::simulate(&fixture, &tx, &Config::default()).unwrap();
    assert_eq!(
        sim.fee,
        U256::from(sim.gas_used) * U256::from(BASEFEE + TIP)
    );

    tx.max_fee_per_gas = u128::from(BASEFEE + TIP / 2);
    let sim = vigil_simulator::simulate(&fixture, &tx, &Config::default()).unwrap();
    assert_eq!(
        sim.fee,
        U256::from(sim.gas_used) * U256::from(BASEFEE + TIP / 2)
    );

    tx.max_fee_per_gas = u128::from(BASEFEE - 1);
    assert!(matches!(
        vigil_simulator::simulate(&fixture, &tx, &Config::default()),
        Err(SimulationError::InvalidTransaction(_))
    ));
}

/// Warm addresses and keys cost gas up front and change what a contract can afford later.
#[test]
fn the_access_list_in_the_signed_bytes_is_part_of_the_simulation() {
    let fixture = transfer();
    let mut tx = fixture.transaction().clone();
    tx.gas_limit = 30_000;
    let plain = vigil_simulator::simulate(&fixture, &tx, &Config::default()).unwrap();
    assert_eq!(plain.gas_used, 21_000);

    tx.access_list = vec![AccessListItem {
        address: tx.to.unwrap(),
        storage_keys: vec![B256::ZERO],
    }];
    let listed = vigil_simulator::simulate(&fixture, &tx, &Config::default()).unwrap();
    // 2,400 for the address and 1,900 for the key.
    assert_eq!(listed.gas_used, 25_300);
}

#[test]
fn the_next_base_fee_follows_the_parent_block() {
    use vigil_simulator::next_base_fee;
    let limit = 30_000_000;
    assert_eq!(next_base_fee(1_000, limit / 2, limit), 1_000);
    assert_eq!(next_base_fee(1_000, limit, limit), 1_125);
    assert_eq!(next_base_fee(1_000, 0, limit), 875);
    // A full block always raises it, even when the rise rounds to nothing.
    assert_eq!(next_base_fee(7, limit, limit), 8);
    assert_eq!(next_base_fee(0, limit, limit), 1);
    assert_eq!(next_base_fee(1_000, 1, 0), 1_000);
}

#[test]
fn the_blob_base_fee_grows_with_the_excess() {
    use vigil_simulator::blob_base_fee;
    assert_eq!(blob_base_fee(0), 1);
    assert!(blob_base_fee(50_000_000) > 1_000);
}

fn read_on_value_path(code: &str) -> Option<bool> {
    let fixture = with_code(code);
    let sim =
        vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap();
    assert_eq!(sim.status, Status::Success, "{code}");
    sim.env_reads
        .iter()
        .find(|read| read.contract == CLOCK && read.opcode == EnvOpcode::Number)
        .map(|read| read.value_path)
}

/// A branch on the block number decides what a contract does on chain whichever way it went
/// in the simulation, so the read counts even when nothing moved in the run.
#[test]
fn a_branch_on_the_environment_puts_the_read_on_the_value_path() {
    // NUMBER & 1, then JUMPI.
    assert_eq!(read_on_value_path("0x43600116600857005b00"), Some(true));
    // The same through memory.
    assert_eq!(read_on_value_path("0x435f525f51600a5700005b00"), Some(true));
    // Read and dropped.
    assert_eq!(read_on_value_path("0x435000"), Some(false));
    // A branch on something else leaves the read alone: NUMBER, POP, ADDRESS, JUMPI.
    assert_eq!(read_on_value_path("0x435030600757005b00"), Some(false));
}

/// A contract that wants to hide from simulation does not have to branch: it can let the
/// environment pick, without a jump, which account it calls. In the run below the quiet
/// account is picked and nothing moves, while on chain the other account is a token that pays
/// the attacker. The value of the read decides the call, so the read is on the value path.
#[test]
fn a_call_whose_target_the_environment_picks_puts_the_read_on_the_value_path() {
    // target = 0xc0ffee ^ ((NUMBER & 1) * (0xc0ffee ^ 0x00c10c)); CALL(gas, target, 0, 0, 0, 0, 0)
    let code = "0x5f5f5f5f5f4360011662c03ee20262c0ffee185af15000";
    assert_eq!(read_on_value_path(code), Some(true));
}

/// The caller stores NUMBER and passes it as call data to a callee that branches on it.
fn number_passed_to_a_branching_callee() -> vigil_simulator::Simulation {
    let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
    // NUMBER stored at 0 and passed as the call data of CALL(gas, 0xc0ffee, 0, 0, 32, 0, 0).
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] =
        Value::from("0x435f525f5f60205f5f62c0ffee5af15000");
    // calldataload(0) & 1, then JUMPI.
    let callee = &mut doc["accounts"][CALLEE];
    callee["code"] = Value::from("0x5f35600116600957005b00");
    // The proxy check reads the implementation slot of every contract the run loaded.
    callee["storage"] = serde_json::json!({
        "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc": "0x0",
    });
    let fixture = Fixture::from_json(&doc.to_string()).unwrap();
    vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap()
}

const CALLEE: &str = "0x0000000000000000000000000000000000c0ffee";

/// The environment value handed to another contract as call data, which branches on it. The
/// callee's jump is decided by the caller's read as surely as a jump in the caller would be.
#[test]
fn an_environment_value_a_callee_branches_on_is_on_the_value_path() {
    let sim = number_passed_to_a_branching_callee();
    assert_eq!(sim.status, Status::Success);
    let on_path = sim
        .env_reads
        .iter()
        .filter(|read| read.opcode == EnvOpcode::Number)
        .any(|read| read.value_path);
    assert!(
        on_path,
        "the block number decided a branch and is not on the value path: {:?}",
        sim.env_reads
    );
}

/// The callee never reads the block itself; what it branches on arrived in its call data, and
/// that is recorded against the code that made the decision.
#[test]
fn a_callee_branching_on_its_call_data_records_the_decision() {
    let sim = number_passed_to_a_branching_callee();
    let callee: Address = CALLEE.parse().unwrap();
    assert!(
        sim.env_reads
            .iter()
            .any(|read| read.opcode == EnvOpcode::Number
                && read.contract == callee
                && read.value_path),
        "{:?}",
        sim.env_reads
    );
}

const GAS_LIMIT_BEFORE_ACCESS_LIST: u64 = 100_000;

fn transfer_with_access_list(access_list: Vec<AccessListItem>) -> u64 {
    let fixture = transfer();
    let mut tx = fixture.transaction().clone();
    tx.gas_limit = GAS_LIMIT_BEFORE_ACCESS_LIST;
    tx.access_list = access_list;
    vigil_simulator::simulate(&fixture, &tx, &Config::default())
        .unwrap()
        .gas_used
}

#[test]
fn every_access_list_entry_and_key_is_charged_and_an_empty_list_costs_nothing() {
    let to = transfer().transaction().to.unwrap();
    let entry = |keys: Vec<B256>| AccessListItem {
        address: to,
        storage_keys: keys,
    };
    assert_eq!(transfer_with_access_list(Vec::new()), 21_000);
    assert_eq!(transfer_with_access_list(vec![entry(Vec::new())]), 23_400);
    assert_eq!(
        transfer_with_access_list(vec![entry(vec![B256::ZERO, B256::repeat_byte(1)])]),
        21_000 + 2_400 + 2 * 1_900
    );
    assert_eq!(
        transfer_with_access_list(vec![entry(Vec::new()), entry(Vec::new())]),
        21_000 + 2 * 2_400
    );
}

#[test]
fn a_fee_cap_exactly_at_the_base_fee_pays_the_base_fee_whatever_the_tip() {
    let fixture = transfer();
    let mut tx = fixture.transaction().clone();
    tx.max_fee_per_gas = u128::from(BASEFEE);
    for tip in [0, 1, u128::from(BASEFEE)] {
        tx.max_priority_fee_per_gas = Some(tip);
        let sim = vigil_simulator::simulate(&fixture, &tx, &Config::default()).unwrap();
        assert_eq!(sim.fee, U256::from(sim.gas_used) * U256::from(BASEFEE));
    }
}

#[test]
fn a_transaction_with_one_gas_price_pays_that_price_in_full() {
    let fixture = transfer();
    let mut tx = fixture.transaction().clone();
    tx.max_priority_fee_per_gas = None;
    tx.max_fee_per_gas = u128::from(BASEFEE) * 3;
    let sim = vigil_simulator::simulate(&fixture, &tx, &Config::default()).unwrap();
    assert_eq!(
        sim.fee,
        U256::from(sim.gas_used) * U256::from(BASEFEE) * U256::from(3)
    );
}

#[test]
fn the_next_base_fee_saturates_and_never_moves_a_quiet_chain() {
    use vigil_simulator::next_base_fee;
    assert_eq!(next_base_fee(u64::MAX, 30_000_000, 30_000_000), u64::MAX);
    assert_eq!(next_base_fee(0, 0, 30_000_000), 0);
    assert_eq!(next_base_fee(0, 30_000_000, 30_000_000), 1);
    // A limit of one has a target of zero, so there is nothing to compare with.
    assert_eq!(next_base_fee(1_000, 1, 1), 1_000);
    assert_eq!(next_base_fee(1_000, u64::MAX, 2), u64::MAX);
}

proptest::proptest! {
    #![proptest_config(proptest::test_runner::Config {
        cases: 512,
        rng_seed: proptest::test_runner::RngSeed::Fixed(0x0056_4947_494c),
        failure_persistence: None,
        ..proptest::test_runner::Config::default()
    })]

    /// One block moves the base fee by at most an eighth, and the direction follows the fullness.
    #[test]
    fn the_next_base_fee_stays_within_an_eighth_of_the_parents(
        base in 0_u64..=u64::MAX / 2,
        used in 0_u64..=30_000_000,
    ) {
        let limit = 30_000_000;
        let next = vigil_simulator::next_base_fee(base, used, limit);
        let eighth = base / 8 + 1;
        proptest::prop_assert!(next <= base.saturating_add(eighth));
        proptest::prop_assert!(next >= base.saturating_sub(eighth));
        proptest::prop_assert_eq!(next > base, used > limit / 2);
    }
}

/// Opcode bytes of every environment value that takes no operand, with the name the report uses.
const ENVIRONMENT_READS: [(u8, EnvOpcode); 8] = [
    (0x42, EnvOpcode::Timestamp),
    (0x43, EnvOpcode::Number),
    (0x41, EnvOpcode::Coinbase),
    (0x44, EnvOpcode::Prevrandao),
    (0x45, EnvOpcode::GasLimit),
    (0x48, EnvOpcode::BaseFee),
    (0x4a, EnvOpcode::BlobBaseFee),
    (0x3a, EnvOpcode::GasPrice),
];

fn is_on_value_path(code: &str, opcode: EnvOpcode) -> bool {
    let fixture = with_code(code);
    let sim =
        vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap();
    assert_eq!(sim.status, Status::Success, "{code}");
    sim.env_reads
        .iter()
        .find(|read| read.contract == CLOCK && read.opcode == opcode)
        .unwrap_or_else(|| panic!("{opcode:?} was not reported for {code}"))
        .value_path
}

fn hex_byte(byte: u8) -> String {
    format!("{byte:02x}")
}

#[test]
fn every_environment_value_that_picks_a_call_target_is_on_the_value_path() {
    for (byte, opcode) in ENVIRONMENT_READS {
        // CALL(gas, 0xc0ffee | (<environment word> & 0), 0, 0, 0, 0, 0): the word never changes
        // the address, but it is an operand of it.
        let code = format!("0x5f5f5f5f5f{}5f1662c0ffee175af15000", hex_byte(byte));
        assert!(is_on_value_path(&code, opcode), "{opcode:?}");
    }
}

#[test]
fn every_environment_value_that_sets_a_call_value_is_on_the_value_path() {
    for (byte, opcode) in ENVIRONMENT_READS {
        // CALL(gas, 0xc0ffee, <environment word> & 0, 0, 0, 0, 0): the value operand derives
        // from the read.
        let code = format!("0x5f5f5f5f{}5f1662c0ffee5af15000", hex_byte(byte));
        assert!(is_on_value_path(&code, opcode), "{opcode:?}");
    }
}

#[test]
fn every_environment_value_written_to_memory_and_sent_as_call_data_is_on_the_value_path() {
    for (byte, opcode) in ENVIRONMENT_READS {
        // MSTORE(0, <environment word>), then CALL(gas, 0xc0ffee, 0, 0, 32, 0, 0).
        let code = format!("0x{}5f525f5f60205f5f62c0ffee5af15000", hex_byte(byte));
        assert!(is_on_value_path(&code, opcode), "{opcode:?}");
    }
}

#[test]
fn every_environment_value_a_branch_depends_on_is_on_the_value_path() {
    for (byte, opcode) in ENVIRONMENT_READS {
        // <environment word> & 1, JUMPI over a STOP.
        let code = format!("0x{}600116600857005b00", hex_byte(byte));
        assert!(is_on_value_path(&code, opcode), "{opcode:?}");
    }
}

#[test]
fn an_environment_value_that_is_read_and_dropped_before_an_unrelated_call_stays_off_the_path() {
    for (byte, opcode) in ENVIRONMENT_READS {
        // <environment word> POP, then CALL(gas, 0xc0ffee, 0, 0, 0, 0, 0) with constants only.
        let code = format!("0x{}505f5f5f5f5f62c0ffee5af15000", hex_byte(byte));
        assert!(!is_on_value_path(&code, opcode), "{opcode:?}");
    }
}

/// A router that refuses an expired deadline: `if (block.timestamp > deadline) revert`. This is
/// what every swap does, so the read is reported; whether it matters is for the caller to judge
/// from the router's age and source.
#[test]
fn a_deadline_check_is_reported_as_a_branch_on_the_timestamp() {
    // CALLDATALOAD(0) TIMESTAMP GT JUMPI(revert) STOP JUMPDEST REVERT
    let fixture = {
        let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
        doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] =
            Value::from("0x5f354211600857005b5f5ffd");
        let deadline = format!("{:064x}", u64::MAX);
        doc["transaction"]["data"] = Value::from(format!("0x{deadline}"));
        Fixture::from_json(&doc.to_string()).unwrap()
    };
    let sim =
        vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap();
    assert_eq!(sim.status, Status::Success);
    assert!(
        sim.env_reads
            .iter()
            .any(|read| read.opcode == EnvOpcode::Timestamp && read.value_path)
    );
}

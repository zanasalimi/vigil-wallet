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
        .unwrap()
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

/// A word that was only ever copied is as clean as the one it was copied from, and one that
/// was copied from the environment is as tainted. Each program below ends in a branch on a
/// word that the environment must not have touched.
#[test]
fn copying_and_swapping_words_keeps_each_word_with_its_own_taint() {
    // NUMBER, 0, DUP1, JUMPI(dest 0, cond 0): the copy is of the zero, not of the block number.
    assert_eq!(read_on_value_path("0x43600080575000"), Some(false));
    // NUMBER, 0, DUP2, POP, SWAP1, POP, 0, JUMPI: only the zero is left to branch on.
    assert_eq!(read_on_value_path("0x4360008150905060005700"), Some(false));
}

/// Words that mix two reads of the same value are still that value.
#[test]
fn two_words_with_the_same_taint_are_not_cancelled_by_combining_them() {
    // NUMBER NUMBER ADD, JUMPI over a STOP.
    assert_eq!(read_on_value_path("0x434301600757005b00"), Some(true));
    // BLOCKHASH(BLOCKHASH(0)) & 1, JUMPI over a STOP.
    let fixture = with_code("0x5f4040600116600a57005b00");
    let sim =
        vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap();
    assert!(
        sim.env_reads
            .iter()
            .any(|read| read.opcode == EnvOpcode::BlockHash && read.value_path),
        "{:?}",
        sim.env_reads
    );
}

#[test]
fn a_value_kept_in_storage_or_memory_carries_its_taint_back_out() {
    // TSTORE(0, NUMBER), TLOAD(0) as the branch condition.
    assert_eq!(read_on_value_path("0x435f5d5f5c600957005b00"), Some(true));
    // MSTORE(0, NUMBER), then RETURNDATASIZE as the condition: the size is read from a frame
    // whose memory holds the block number.
    assert_eq!(read_on_value_path("0x435f523d600857005b00"), Some(true));
}

#[test]
fn a_call_whose_operand_and_memory_share_a_taint_is_still_on_the_value_path() {
    // MSTORE(0, NUMBER), then CALL(gas, 0xc0ffee, NUMBER & 0, 0, 32, 0, 0).
    let code = "0x435f525f5f60205f435f1662c0ffee5af15000";
    assert_eq!(read_on_value_path(code), Some(true));
}

fn with_callee(caller: &str, callee: &str) -> vigil_simulator::Simulation {
    let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] = Value::from(caller);
    let account = &mut doc["accounts"][CALLEE];
    account["code"] = Value::from(callee);
    account["storage"] = serde_json::json!({
        "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc": "0x0",
    });
    let fixture = Fixture::from_json(&doc.to_string()).unwrap();
    vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap()
}

/// What a callee copies out of its call data carries the caller's taint, like a load does.
#[test]
fn call_data_copied_into_memory_keeps_the_callers_taint() {
    let sim = with_callee(
        "0x435f525f5f60205f5f62c0ffee5af15000",
        // CALLDATACOPY(0, 0, 32), MLOAD(0) & 1, JUMPI.
        "0x60205f5f375f51600116600e57005b00",
    );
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

/// The word a call leaves behind says whether the callee got through, so a caller that
/// branches on it branches on whatever the callee read.
#[test]
fn branching_on_the_result_of_a_call_is_branching_on_what_the_callee_read() {
    let sim = with_callee(
        "0x5f5f5f5f5f62c0ffee5af1600f57005b00",
        // NUMBER, POP.
        "0x435000",
    );
    assert!(
        sim.env_reads
            .iter()
            .any(|read| read.opcode == EnvOpcode::Number
                && read.contract == CLOCK
                && read.value_path),
        "{:?}",
        sim.env_reads
    );
}

/// A contract that gives away its balance as it ends moves value, so a read it made on the
/// way is on the value path; with nothing to give it is not.
#[test]
fn a_self_destruct_moves_value_only_when_there_is_a_balance_to_move() {
    // NUMBER, POP, SELFDESTRUCT(0xc0ffee).
    let code = "0x435062c0ffeeff";
    for (balance, want) in [("0x1", Some(true)), ("0x0", Some(false))] {
        let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
        let account = &mut doc["accounts"][CLOCK.to_string().to_lowercase()];
        account["code"] = Value::from(code);
        account["balance"] = Value::from(balance);
        doc["transaction"]["gas_limit"] = Value::from("0x30d40");
        let fixture = Fixture::from_json(&doc.to_string()).unwrap();
        let sim =
            vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap();
        let found = sim
            .env_reads
            .iter()
            .find(|read| read.contract == CLOCK && read.opcode == EnvOpcode::Number)
            .map(|read| read.value_path);
        assert_eq!(found, want, "balance {balance}");
    }
}

const DEEPER: &str = "0x0000000000000000000000000000000000c0ffe2";

fn with_chain_of_calls(
    caller: &str,
    middle: &str,
    last: &str,
    clock_balance: &str,
) -> vigil_simulator::Simulation {
    let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] = Value::from(caller);
    doc["accounts"][CLOCK.to_string().to_lowercase()]["balance"] = Value::from(clock_balance);
    doc["transaction"]["gas_limit"] = Value::from("0x30d40");
    // Where a CREATE from the contract lands: looked up before it exists, so it is recorded
    // as absent.
    doc["accounts"][CLOCK.create(1).to_string().to_lowercase()] = Value::Null;
    for (account, code) in [(CALLEE, middle), (DEEPER, last)] {
        doc["accounts"][account] = serde_json::json!({
            "balance": "0x0",
            "code": code,
            "nonce": "0x1",
            "storage": {
                "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc": "0x0",
            },
        });
    }
    let fixture = Fixture::from_json(&doc.to_string()).unwrap();
    vigil_simulator::simulate(&fixture, fixture.transaction(), &Config::default()).unwrap()
}

fn clock_read(sim: &vigil_simulator::Simulation, opcode: EnvOpcode) -> Option<bool> {
    sim.env_reads
        .iter()
        .find(|read| read.contract == CLOCK && read.opcode == opcode)
        .map(|read| read.value_path)
}

/// What a contract two calls down read still decides the branch of the contract at the top,
/// whether it looks at the word the middle call returned or at memory the call wrote to.
#[test]
fn what_a_nested_callee_read_reaches_every_caller_above_it() {
    let call_middle = "5f5f5f5f5f62c0ffee5af1";
    let middle = "0x5f5f5f5f5f62c0ffe25af15000";
    let last = "0x435000";
    let on_result =
        with_chain_of_calls(&format!("0x{call_middle}600f57005b00"), middle, last, "0x0");
    assert_eq!(clock_read(&on_result, EnvOpcode::Number), Some(true));
    // CALL, POP, then MLOAD(0) as the condition.
    let on_memory = with_chain_of_calls(
        &format!("0x{call_middle}505f5160125700 5b00").replace(' ', ""),
        middle,
        last,
        "0x0",
    );
    assert_eq!(clock_read(&on_memory, EnvOpcode::Number), Some(true));
}

/// A read is on the value path when anything the call tree does after it moves value, here a
/// call that carries wei, and not when the same call carries none.
#[test]
fn a_read_in_a_call_that_moves_value_is_on_the_value_path() {
    // NUMBER, POP, CALL(gas, 0xc0ffee, value, 0, 0, 0, 0), POP.
    for (value, want) in [("6001", Some(true)), ("5f", Some(false))] {
        let code = format!("0x43505f5f5f5f{value}62c0ffee5af15000");
        let sim = with_chain_of_calls(&code, "0x00", "0x00", "0x1");
        assert_eq!(clock_read(&sim, EnvOpcode::Number), want, "value {value}");
    }
}

/// An event that is not a token event is not value moving, whatever it carries.
#[test]
fn an_event_that_is_not_a_token_event_does_not_move_value() {
    // NUMBER, POP, LOG0(0, 0).
    let sim = with_chain_of_calls(
        "0x4350 5f5fa05000".replace(' ', "").as_str(),
        "0x00",
        "0x00",
        "0x0",
    );
    assert_eq!(clock_read(&sim, EnvOpcode::Number), Some(false));
}

/// A contract that creates another is its caller for the purpose of what is read, and what
/// the creating contract reads afterwards is still its own.
#[test]
fn a_create_is_a_call_of_its_own() {
    // PUSH3 initcode (NUMBER POP STOP), MSTORE(0, it), CREATE(value, 29, 3), POP, NUMBER, POP.
    for (value, want) in [("6001", true), ("5f", false)] {
        let code = format!("0x624350005f526003601d{value}f050435000");
        let sim = with_chain_of_calls(&code, "0x00", "0x00", "0x1");
        assert_eq!(
            clock_read(&sim, EnvOpcode::Number),
            Some(want),
            "after the create"
        );
        let created = sim
            .env_reads
            .iter()
            .filter(|read| read.opcode == EnvOpcode::Number && read.contract != CLOCK)
            .map(|read| read.value_path)
            .collect::<Vec<_>>();
        assert_eq!(created, vec![want], "value {value}");
    }
}

#[test]
fn the_step_budget_allows_exactly_that_many_instructions() {
    // NUMBER, POP, STOP.
    let fixture = with_code("0x435000");
    let run = |max_steps| {
        let config = Config {
            max_steps,
            ..Config::default()
        };
        vigil_simulator::simulate(&fixture, fixture.transaction(), &config)
            .unwrap()
            .status
    };
    assert_eq!(run(3), Status::Success);
    assert_eq!(run(2), Status::Halted(vigil_simulator::Halt::StepBudget));
}

/// The creating contract's own branch, taken after the create returned, is recorded against it
/// and not against the contract it created.
#[test]
fn a_branch_after_a_create_belongs_to_the_creator() {
    // CREATE(0, 29, 3) of NUMBER POP STOP, POP, then NUMBER & 1 as a JUMPI condition.
    let sim = with_chain_of_calls(
        "0x624350005f526003601d5ff05043600116601557005b00",
        "0x00",
        "0x00",
        "0x0",
    );
    assert_eq!(clock_read(&sim, EnvOpcode::Number), Some(true));
}

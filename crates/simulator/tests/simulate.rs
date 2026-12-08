#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test helpers fail the test by panicking"
)]

use alloy_primitives::{Address, Bytes, U256, address};
use serde_json::Value;
use vigil_simulator::{
    Approval, BalanceVerdict, Config, EnvOpcode, EnvRead, Fixture, Halt, NativeChange,
    ProxyImplementation, RevertReason, SenderBalanceCheck, Simulation, SimulationError, StateError,
    Status, TokenFlow, TokenStandard,
};

const SENDER: Address = address!("00000000000000000000000000000000000a11ce");
const RECIPIENT: Address = address!("0000000000000000000000000000000000000b0b");
const SPENDER: Address = address!("000000000000000000000000000000000000c0de");
const TOKEN: Address = address!("0000000000000000000000000000000000007070");
const PROXY: Address = address!("0000000000000000000000000000000000009090");
const IMPL: Address = address!("000000000000000000000000000000000000beef");
const CLOCK: Address = address!("000000000000000000000000000000000000c10c");
const LOOP: Address = address!("0000000000000000000000000000000000001007");

const BASEFEE: u64 = 10_000_000_000;

fn eth(n: u64) -> U256 {
    U256::from(n) * U256::from(10u64).pow(U256::from(18))
}

fn fixture(json: &str) -> Fixture {
    Fixture::from_json(json).unwrap()
}

fn run(fixture: &Fixture, config: &Config) -> Result<Simulation, SimulationError> {
    vigil_simulator::simulate(fixture, fixture.transaction(), config)
}

fn run_default(json: &str) -> Simulation {
    let fixture = fixture(json);
    run(&fixture, &Config::default()).unwrap()
}

fn fee(sim: &Simulation) -> U256 {
    U256::from(sim.gas_used) * U256::from(BASEFEE)
}

/// Edits a fixture document, for cases that differ from a committed fixture in one field.
fn edited(json: &str, edit: impl FnOnce(&mut Value)) -> Fixture {
    let mut doc: Value = serde_json::from_str(json).unwrap();
    edit(&mut doc);
    Fixture::from_json(&doc.to_string()).unwrap()
}

fn set_code(doc: &mut Value, account: Address, code: &str) {
    doc["accounts"][account.to_string().to_lowercase()]["code"] = Value::from(code);
}

const ETH_TRANSFER: &str = include_str!("fixtures/eth_transfer.json");
const ERC20_TRANSFER: &str = include_str!("fixtures/erc20_transfer.json");
const ERC20_REVERTS: &str = include_str!("fixtures/erc20_transfer_reverts.json");
const FEE_ON_TRANSFER: &str = include_str!("fixtures/fee_on_transfer.json");
const APPROVE_MAX: &str = include_str!("fixtures/erc20_approve_max_via_proxy.json");
const READS_TIMESTAMP: &str = include_str!("fixtures/reads_timestamp.json");
const INFINITE_LOOP: &str = include_str!("fixtures/infinite_loop.json");

#[test]
fn eth_transfer_moves_value_and_charges_the_fee() {
    let sim = run_default(ETH_TRANSFER);

    assert_eq!(sim.status, Status::Success);
    assert_eq!(sim.block_number, 21_000_000);
    assert_eq!(sim.gas_used, 21_000);
    assert_eq!(sim.fee, fee(&sim));
    assert_eq!(
        sim.native_changes,
        vec![
            NativeChange {
                account: RECIPIENT,
                before: eth(1) / U256::from(2),
                after: eth(3) / U256::from(2)
            },
            NativeChange {
                account: SENDER,
                before: eth(10),
                after: eth(9) - fee(&sim)
            },
        ]
    );
    assert!(sim.token_flows.is_empty());
    assert!(sim.sender_balances.is_empty());
    assert!(sim.approvals.is_empty());
    assert!(sim.env_reads.is_empty());
    assert!(sim.proxies.is_empty());
}

#[test]
fn erc20_transfer_reports_flows_verified_against_balance_of() {
    let sim = run_default(ERC20_TRANSFER);

    assert_eq!(sim.status, Status::Success);
    assert_eq!(
        sim.token_flows,
        vec![
            TokenFlow {
                token: TOKEN,
                standard: TokenStandard::Erc20,
                id: None,
                holder: RECIPIENT,
                received: eth(250),
                sent: U256::ZERO,
            },
            TokenFlow {
                token: TOKEN,
                standard: TokenStandard::Erc20,
                id: None,
                holder: SENDER,
                received: U256::ZERO,
                sent: eth(250),
            },
        ]
    );
    assert_eq!(
        sim.sender_balances,
        vec![SenderBalanceCheck {
            token: TOKEN,
            standard: TokenStandard::Erc20,
            id: None,
            before: Some(eth(1000)),
            after: Some(eth(750)),
            verdict: BalanceVerdict::Consistent,
        }]
    );
    assert_eq!(
        sim.native_changes,
        vec![NativeChange {
            account: SENDER,
            before: eth(10),
            after: eth(10) - fee(&sim)
        }]
    );
    assert!(sim.approvals.is_empty());
    assert!(sim.proxies.is_empty());
}

#[test]
fn approve_max_through_a_proxy_reports_the_approval_and_implementation_slot() {
    let sim = run_default(APPROVE_MAX);

    assert_eq!(sim.status, Status::Success);
    assert_eq!(
        sim.approvals,
        vec![Approval::Erc20 {
            token: PROXY,
            owner: SENDER,
            spender: SPENDER,
            amount: U256::MAX
        }]
    );
    assert_eq!(
        sim.proxies,
        vec![ProxyImplementation {
            proxy: PROXY,
            implementation: IMPL.into_word()
        }]
    );
    assert!(sim.token_flows.is_empty());
}

#[test]
fn revert_reason_is_decoded_and_no_tokens_move() {
    let sim = run_default(ERC20_REVERTS);

    assert_eq!(
        sim.status,
        Status::Reverted(RevertReason::Error("insufficient balance".to_owned()))
    );
    assert!(sim.token_flows.is_empty());
    assert!(sim.sender_balances.is_empty());
    assert_eq!(
        sim.native_changes,
        vec![NativeChange {
            account: SENDER,
            before: eth(10),
            after: eth(10) - fee(&sim)
        }]
    );
}

#[test]
fn hidden_fee_on_transfer_is_flagged_as_a_mismatch() {
    let sim = run_default(FEE_ON_TRANSFER);

    assert_eq!(sim.status, Status::Success);
    assert_eq!(
        sim.sender_balances,
        vec![SenderBalanceCheck {
            token: TOKEN,
            standard: TokenStandard::Erc20,
            id: None,
            before: Some(eth(1000)),
            after: Some(eth(899)),
            verdict: BalanceVerdict::Mismatch,
        }]
    );
}

#[test]
fn balance_checks_beyond_the_budget_are_unverifiable() {
    let fixture = fixture(ERC20_TRANSFER);
    let config = Config {
        max_balance_checks: 0,
        ..Config::default()
    };
    let sim = run(&fixture, &config).unwrap();

    assert_eq!(
        sim.sender_balances,
        vec![SenderBalanceCheck {
            token: TOKEN,
            standard: TokenStandard::Erc20,
            id: None,
            before: None,
            after: None,
            verdict: BalanceVerdict::Unverifiable,
        }]
    );
}

#[test]
fn timestamp_read_on_the_executed_path_is_flagged_and_dead_code_is_not() {
    let sim = run_default(READS_TIMESTAMP);

    assert_eq!(sim.status, Status::Success);
    assert_eq!(
        sim.env_reads,
        vec![EnvRead {
            opcode: EnvOpcode::Timestamp,
            contract: CLOCK,
            value_path: false,
        }]
    );
}

#[test]
fn every_environment_opcode_is_flagged() {
    // ORIGIN COINBASE NUMBER GASLIMIT PREVRANDAO TIMESTAMP
    let fixture = edited(READS_TIMESTAMP, |doc| {
        set_code(doc, CLOCK, "0x324143454442")
    });
    let sim = run(&fixture, &Config::default()).unwrap();

    let opcodes: Vec<EnvOpcode> = sim.env_reads.iter().map(|read| read.opcode).collect();
    assert_eq!(
        opcodes,
        vec![
            EnvOpcode::Timestamp,
            EnvOpcode::Number,
            EnvOpcode::Coinbase,
            EnvOpcode::Prevrandao,
            EnvOpcode::GasLimit,
            EnvOpcode::Origin,
        ]
    );
    assert!(sim.env_reads.iter().all(|read| read.contract == CLOCK));
}

#[test]
fn running_out_of_gas_halts() {
    let sim = run_default(INFINITE_LOOP);

    assert_eq!(sim.status, Status::Halted(Halt::OutOfGas));
    assert_eq!(sim.gas_used, 1_000_000);
}

#[test]
fn gas_limit_above_the_cap_is_rejected_before_execution() {
    let fixture = fixture(INFINITE_LOOP);
    let config = Config {
        max_gas: 999_999,
        ..Config::default()
    };

    assert!(matches!(
        run(&fixture, &config),
        Err(SimulationError::GasLimitAboveCap)
    ));
}

#[test]
fn step_budget_stops_execution() {
    let fixture = fixture(INFINITE_LOOP);
    let config = Config {
        max_steps: 1_000,
        ..Config::default()
    };

    assert_eq!(
        run(&fixture, &config).unwrap().status,
        Status::Halted(Halt::StepBudget)
    );
}

#[test]
fn memory_limit_stops_execution() {
    // PUSH3 0x020000 MLOAD: expands memory to 128 KiB.
    let fixture = edited(INFINITE_LOOP, |doc| set_code(doc, LOOP, "0x6202000051"));

    let within = run(&fixture, &Config::default()).unwrap();
    assert_eq!(within.status, Status::Success);

    let config = Config {
        memory_limit: 64 * 1024,
        ..Config::default()
    };
    assert_eq!(
        run(&fixture, &config).unwrap().status,
        Status::Halted(Halt::MemoryLimit)
    );
}

#[test]
fn memory_limit_in_a_nested_call_aborts_the_whole_transaction() {
    let inner = address!("0000000000000000000000000000000000001008");
    let fixture = edited(INFINITE_LOOP, |doc| {
        // CALL(gas, inner, 0, 0, 0, 0, 0) and ignore the result: a caller that swallows the
        // failure must not turn an aborted simulation into a success.
        set_code(doc, LOOP, "0x5f5f5f5f5f6110085af100");
        let mut account = doc["accounts"][LOOP.to_string().to_lowercase()].clone();
        account["code"] = Value::from("0x6202000051");
        doc["accounts"][inner.to_string().to_lowercase()] = account;
    });

    assert_eq!(
        run(&fixture, &Config::default()).unwrap().status,
        Status::Success
    );

    let config = Config {
        memory_limit: 64 * 1024,
        ..Config::default()
    };
    assert_eq!(
        run(&fixture, &config).unwrap().status,
        Status::Halted(Halt::MemoryLimit)
    );
}

#[test]
fn contract_creation_runs_init_code() {
    let created = SENDER.create(7);
    let fixture = edited(ETH_TRANSFER, |doc| {
        doc["accounts"][created.to_string().to_lowercase()] = Value::Null;
    });
    let mut tx = fixture.transaction().clone();
    tx.to = None;
    tx.value = U256::ZERO;
    // Init code returning one byte of runtime code: MSTORE8(0, 0) RETURN(0, 1).
    tx.data = Bytes::from_static(&[0x5f, 0x5f, 0x53, 0x60, 0x01, 0x5f, 0xf3]);
    tx.gas_limit = 100_000;

    let sim = vigil_simulator::simulate(&fixture, &tx, &Config::default()).unwrap();

    assert_eq!(sim.status, Status::Success);
    assert_eq!(
        sim.native_changes,
        vec![NativeChange {
            account: SENDER,
            before: eth(10),
            after: eth(10) - fee(&sim)
        }]
    );
    assert!(sim.proxies.is_empty());
}

#[test]
fn chain_id_mismatch_is_rejected() {
    let fixture = fixture(ETH_TRANSFER);
    let mut tx = fixture.transaction().clone();
    tx.chain_id = 10;

    assert!(matches!(
        vigil_simulator::simulate(&fixture, &tx, &Config::default()),
        Err(SimulationError::ChainMismatch)
    ));
}

#[test]
fn oversized_calldata_is_rejected() {
    let fixture = fixture(ERC20_TRANSFER);
    let config = Config::default();
    let mut tx = fixture.transaction().clone();
    tx.data = Bytes::from(vec![0u8; config.max_calldata_bytes + 1]);

    assert!(matches!(
        vigil_simulator::simulate(&fixture, &tx, &config),
        Err(SimulationError::CalldataTooLarge)
    ));
}

#[test]
fn access_outside_the_recorded_state_fails_loudly() {
    let fixture = edited(ETH_TRANSFER, |doc| {
        doc["accounts"]
            .as_object_mut()
            .unwrap()
            .remove(&RECIPIENT.to_string().to_lowercase());
    });

    assert!(matches!(
        run(&fixture, &Config::default()),
        Err(SimulationError::State(StateError::NotRecorded))
    ));
}

#[test]
fn state_read_budget_is_enforced() {
    let fixture = fixture(ERC20_TRANSFER);
    let config = Config {
        max_state_reads: 2,
        ..Config::default()
    };

    assert!(matches!(
        run(&fixture, &config),
        Err(SimulationError::StateReadLimit)
    ));
}

const COINBASE: &str = "0000000000000000000000000000000000c0ffee";
const TRANSFER_TOPIC: &str = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

fn read_of(opcode: EnvOpcode, value_path: bool) -> EnvRead {
    EnvRead {
        opcode,
        contract: CLOCK,
        value_path,
    }
}

fn with_value(doc: &mut Value, wei: &str) {
    doc["transaction"]["value"] = Value::from(wei);
}

#[test]
fn gasleft_is_flagged_but_the_gas_a_call_forwards_is_not() {
    // GAS POP STOP: the contract looks at the gas it has left.
    let reads_gas = edited(READS_TIMESTAMP, |doc| set_code(doc, CLOCK, "0x5a5000"));
    let sim = run(&reads_gas, &Config::default()).unwrap();
    assert_eq!(sim.env_reads, vec![read_of(EnvOpcode::GasLeft, false)]);

    // Five zero arguments, the callee, then GAS CALL: what every compiled call does.
    let code = format!("0x5f5f5f5f5f73{COINBASE:0>40}5af15000");
    let forwards = edited(READS_TIMESTAMP, |doc| set_code(doc, CLOCK, &code));
    let sim = run(&forwards, &Config::default()).unwrap();
    assert_eq!(sim.status, Status::Success);
    assert!(sim.env_reads.is_empty());
}

#[test]
fn a_read_in_a_frame_that_moves_native_value_is_on_a_value_path() {
    let sent = edited(READS_TIMESTAMP, |doc| with_value(doc, "0x1"));
    let sim = run(&sent, &Config::default()).unwrap();
    assert_eq!(sim.env_reads, vec![read_of(EnvOpcode::Timestamp, true)]);

    let idle = run_default(READS_TIMESTAMP);
    assert_eq!(idle.env_reads, vec![read_of(EnvOpcode::Timestamp, false)]);
}

#[test]
fn a_read_beside_a_token_event_is_on_a_value_path_whatever_the_order() {
    // TIMESTAMP POP, then LOG1 with the ERC-20 `Transfer` topic.
    let code = format!("0x42507f{TRANSFER_TOPIC}5f5fa100");
    let logged = edited(READS_TIMESTAMP, |doc| set_code(doc, CLOCK, &code));
    let sim = run(&logged, &Config::default()).unwrap();
    assert_eq!(sim.env_reads, vec![read_of(EnvOpcode::Timestamp, true)]);
}

#[test]
fn a_callers_read_counts_when_a_callee_moves_value() {
    // The clock reads TIMESTAMP and calls the coinbase account with 1 wei; the coinbase is
    // an empty account, so the transfer happens inside the child frame.
    let code = format!("0x4250 5f5f5f5f 6001 73{COINBASE:0>40} 5a f1 50 00").replace(' ', "");
    let nested = edited(READS_TIMESTAMP, |doc| {
        set_code(doc, CLOCK, &code);
        doc["accounts"][CLOCK.to_string().to_lowercase()]["balance"] = Value::from("0x1");
        // Paying an empty account costs more gas than the fixture allows by default.
        doc["transaction"]["gas_limit"] = Value::from("0x30d40");
    });
    let sim = run(&nested, &Config::default()).unwrap();
    assert_eq!(sim.status, Status::Success);
    assert_eq!(sim.env_reads, vec![read_of(EnvOpcode::Timestamp, true)]);
}

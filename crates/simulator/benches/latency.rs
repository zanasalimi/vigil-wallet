//! Simulation latency over recorded state: `cargo bench -p vigil-simulator --bench latency`.
//!
//! The API runs a transaction once at the next block and up to seven more times at later
//! blocks to see whether its effect depends on the clock, so one request costs eight runs.
//! The bench times a single run and a full request for a plain transfer, a token transfer, an
//! approval, a permit and a swap-like call. Chain state is replayed from memory, so what it
//! reports is compute. A second pass charges a fixed round trip for every distinct account or
//! slot the run reads, which is the worst case for a node that was not warmed with an access
//! list; the API pays one round trip instead of one per read when the warm-up succeeds.

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a bench fails by panicking"
)]

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::io::Write;
use std::time::{Duration, Instant};

use alloy_primitives::{Address, B256, U256, address, hex, keccak256};
use serde_json::{Value, json};
use vigil_simulator::{
    AccountState, BlockContext, Config, Fixture, StateError, StateSource, Status,
};

const LATER_RUNS: usize = 7;
const SAMPLES: usize = 400;
const COLD_SAMPLES: usize = 40;
const WARM_UP: usize = 20;
const ROUND_TRIP: Duration = Duration::from_millis(30);

const SENDER: Address = address!("00000000000000000000000000000000000a11ce");
const SPENDER: Address = address!("000000000000000000000000000000000000c0de");
const TOKEN: Address = address!("0000000000000000000000000000000000007070");
const ROUTER: Address = address!("00000000000000000000000000000000000057a9");
const ECRECOVER: Address = address!("0000000000000000000000000000000000000001");
const PERMIT_TOKEN: Address = address!("0000000000000000000000000000000000007071");

const ETH_TRANSFER: &str = include_str!("../tests/fixtures/eth_transfer.json");
const ERC20_TRANSFER: &str = include_str!("../tests/fixtures/erc20_transfer.json");
const APPROVE_MAX: &str = include_str!("../tests/fixtures/erc20_approve_max_via_proxy.json");

const EIP1967_IMPLEMENTATION: &str =
    "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc";
const APPROVAL_TOPIC: &str = "0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925";

/// Replays a fixture, counts the distinct reads and optionally charges a round trip for each.
struct Metered<'a> {
    inner: &'a Fixture,
    round_trip: Duration,
    seen: RefCell<BTreeSet<(Address, Option<U256>)>>,
}

impl<'a> Metered<'a> {
    fn new(inner: &'a Fixture, round_trip: Duration) -> Self {
        Self {
            inner,
            round_trip,
            seen: RefCell::default(),
        }
    }

    fn touch(&self, key: (Address, Option<U256>)) {
        if self.seen.borrow_mut().insert(key) && !self.round_trip.is_zero() {
            std::thread::sleep(self.round_trip);
        }
    }

    fn distinct_reads(&self) -> usize {
        self.seen.borrow().len()
    }
}

impl StateSource for Metered<'_> {
    fn chain_id(&self) -> u64 {
        self.inner.chain_id()
    }

    fn block(&self) -> BlockContext {
        self.inner.block()
    }

    fn account(&self, address: Address) -> Result<Option<AccountState>, StateError> {
        self.touch((address, None));
        self.inner.account(address)
    }

    fn storage(&self, address: Address, slot: U256) -> Result<U256, StateError> {
        self.touch((address, Some(slot)));
        self.inner.storage(address, slot)
    }

    fn block_hash(&self, number: u64) -> Result<B256, StateError> {
        self.inner.block_hash(number)
    }
}

/// Assembles the few opcodes the bench contracts use. Words are opcode names, `PUSH<n>`
/// followed by a hex literal, or a bare hex literal sized to its digits.
fn assemble(source: &str) -> String {
    let mut code = Vec::new();
    let mut words = source.split_whitespace();
    while let Some(word) = words.next() {
        let width = word
            .strip_prefix("PUSH")
            .and_then(|n| n.parse::<usize>().ok())
            .filter(|n| *n > 0);
        if let Some(width) = width {
            code.push(0x5f + u8::try_from(width).unwrap());
            let literal = words.next().unwrap().trim_start_matches("0x");
            let padded = format!("{literal:0>width$}", width = width * 2);
            let bytes = hex::decode(&padded).unwrap_or_else(|_| panic!("bad literal {padded}"));
            assert_eq!(bytes.len(), width, "literal wider than its PUSH");
            code.extend(bytes);
            continue;
        }
        code.push(match word {
            "STOP" => 0x00,
            "ADD" => 0x01,
            "KECCAK256" => 0x20,
            "CALLER" => 0x33,
            "CALLDATALOAD" => 0x35,
            "CALLDATACOPY" => 0x37,
            "POP" => 0x50,
            "MSTORE" => 0x52,
            "SLOAD" => 0x54,
            "SSTORE" => 0x55,
            "GAS" => 0x5a,
            "PUSH0" => 0x5f,
            "SWAP1" => 0x90,
            "SHL" => 0x1b,
            "SHR" => 0x1c,
            "EQ" => 0x14,
            "JUMPI" => 0x57,
            "JUMPDEST" => 0x5b,
            "REVERT" => 0xfd,
            "LOG3" => 0xa3,
            "CALL" => 0xf1,
            "STATICCALL" => 0xfa,
            other => panic!("unknown opcode {other}"),
        });
    }
    format!("0x{}", hex::encode(code))
}

fn slot_of(key: Address, slot: U256) -> U256 {
    let mut word = [0_u8; 64];
    word[12..32].copy_from_slice(key.as_slice());
    word[32..].copy_from_slice(&slot.to_be_bytes::<32>());
    U256::from_be_bytes(keccak256(word).0)
}

fn slot_key(slot: U256) -> String {
    format!("{slot:#066x}")
}

fn account(doc: &mut Value, address: Address, code: &str, storage: Value) {
    doc["accounts"][format!("{address:#x}")] = json!({
        "balance": "0x0",
        "code": code,
        "nonce": "0x1",
        "storage": storage,
    });
}

fn calldata(selector: &str, words: &[U256]) -> String {
    let mut data = selector.to_owned();
    for word in words {
        data.push_str(&format!("{word:064x}"));
    }
    data
}

fn word(address: Address) -> U256 {
    U256::from_be_slice(address.as_slice())
}

/// A call that reads and writes the router's own storage, then pays the caller in tokens.
fn swap_like() -> Fixture {
    let mut doc: Value = serde_json::from_str(ERC20_TRANSFER).unwrap();
    let code = assemble(&format!(
        "PUSH0 SLOAD POP PUSH0 SLOAD PUSH1 1 ADD PUSH0 SSTORE \
         PUSH4 a9059cbb PUSH1 e0 SHL PUSH0 MSTORE CALLER PUSH1 4 MSTORE \
         PUSH2 03e8 PUSH1 24 MSTORE \
         PUSH0 PUSH0 PUSH1 44 PUSH0 PUSH0 PUSH20 {TOKEN:x} GAS CALL POP STOP"
    ));
    account(
        &mut doc,
        ROUTER,
        &code,
        json!({ slot_key(U256::ZERO): "0x1", EIP1967_IMPLEMENTATION: "0x0" }),
    );
    let router_balance = slot_key(slot_of(ROUTER, U256::ZERO));
    doc["accounts"][format!("{TOKEN:#x}")]["storage"][router_balance] =
        json!("0x3635c9adc5dea00000");
    doc["transaction"] = json!({
        "chain_id": "0x1",
        "data": "0x",
        "from": format!("{SENDER:#x}"),
        "gas_limit": "0x30d40",
        "to": format!("{ROUTER:#x}"),
        "value": "0x16345785d8a0000",
    });
    Fixture::from_json(&doc.to_string()).unwrap()
}

/// A token whose `permit` runs an `ecrecover` and then sets an allowance.
fn permit() -> Fixture {
    let mut doc: Value = serde_json::from_str(ERC20_TRANSFER).unwrap();
    let code = assemble(&format!(
        "PUSH0 CALLDATALOAD PUSH1 e0 SHR PUSH4 d505accf EQ PUSH1 11 JUMPI PUSH0 PUSH0 REVERT JUMPDEST \
         PUSH1 80 PUSH0 PUSH0 CALLDATACOPY PUSH0 PUSH0 PUSH1 80 PUSH0 PUSH1 1 GAS STATICCALL POP \
         PUSH1 4 CALLDATALOAD PUSH0 MSTORE PUSH1 1 PUSH1 20 MSTORE \
         PUSH1 40 PUSH0 KECCAK256 PUSH1 20 MSTORE \
         PUSH1 24 CALLDATALOAD PUSH0 MSTORE PUSH1 40 PUSH0 KECCAK256 \
         PUSH1 44 CALLDATALOAD SWAP1 SSTORE \
         PUSH1 44 CALLDATALOAD PUSH0 MSTORE \
         PUSH1 24 CALLDATALOAD PUSH1 4 CALLDATALOAD PUSH32 {topic} PUSH1 20 PUSH0 LOG3 STOP",
        topic = APPROVAL_TOPIC.trim_start_matches("0x"),
    ));
    // The precompile is looked up like any account and holds nothing.
    doc["accounts"][format!("{ECRECOVER:#x}")] = Value::Null;
    let inner = slot_of(SENDER, U256::from(1));
    let allowance = slot_of(SPENDER, inner);
    account(
        &mut doc,
        PERMIT_TOKEN,
        &code,
        json!({
            slot_key(allowance): "0x0",
            EIP1967_IMPLEMENTATION: "0x0",
        }),
    );
    let data = calldata(
        "0xd505accf",
        &[
            word(SENDER),
            word(SPENDER),
            U256::MAX,
            U256::from(1_800_000_000_u64),
            U256::from(27),
            U256::from(1),
            U256::from(2),
        ],
    );
    doc["transaction"] = json!({
        "chain_id": "0x1",
        "data": data,
        "from": format!("{SENDER:#x}"),
        "gas_limit": "0x30d40",
        "to": format!("{PERMIT_TOKEN:#x}"),
        "value": "0x0",
    });
    Fixture::from_json(&doc.to_string()).unwrap()
}

fn recorded(json: &str) -> Fixture {
    Fixture::from_json(json).unwrap()
}

fn percentile(sorted: &[Duration], percent: usize) -> Duration {
    let last = sorted.len().saturating_sub(1);
    sorted
        .get((last * percent).div_ceil(100))
        .copied()
        .unwrap_or_default()
}

fn micros(duration: Duration) -> u128 {
    duration.as_micros()
}

/// One API request: the run at the next block plus the runs at later blocks.
fn request(source: &dyn StateSource, fixture: &Fixture, config: &Config) -> (Duration, Duration) {
    let first = Instant::now();
    vigil_simulator::simulate(source, fixture.transaction(), config).unwrap();
    let single = first.elapsed();
    for _ in 0..LATER_RUNS {
        vigil_simulator::simulate(source, fixture.transaction(), config).unwrap();
    }
    (single, first.elapsed())
}

/// A scenario that stops succeeding would time an error path, so each is checked once.
fn assert_succeeds(name: &str, fixture: &Fixture, config: &Config) {
    let outcome = vigil_simulator::simulate(fixture, fixture.transaction(), config).unwrap();
    assert_eq!(outcome.status, Status::Success, "{name} did not succeed");
    let effects =
        outcome.native_changes.len() + outcome.token_flows.len() + outcome.approvals.len();
    assert!(effects > 0, "{name} had no visible effect");
}

fn main() {
    let scenarios = [
        ("eth transfer", recorded(ETH_TRANSFER)),
        ("erc20 transfer", recorded(ERC20_TRANSFER)),
        ("approve max via proxy", recorded(APPROVE_MAX)),
        ("permit", permit()),
        ("swap-like", swap_like()),
    ];
    let config = Config::default();
    for (name, fixture) in &scenarios {
        assert_succeeds(name, fixture, &config);
    }
    let mut out = std::io::stdout().lock();
    writeln!(
        out,
        "{:<24} {:>10} {:>10} {:>12} {:>12} {:>8} {:>14}",
        "scenario", "run p50", "run p95", "request p50", "request p95", "reads", "cold request"
    )
    .unwrap();
    for (name, fixture) in &scenarios {
        let source = Metered::new(fixture, Duration::ZERO);
        for _ in 0..WARM_UP {
            request(&source, fixture, &config);
        }
        let (mut runs, mut requests): (Vec<_>, Vec<_>) = (0..SAMPLES)
            .map(|_| request(&source, fixture, &config))
            .unzip();
        runs.sort();
        requests.sort();

        let cold = (0..COLD_SAMPLES)
            .map(|_| {
                let source = Metered::new(fixture, ROUND_TRIP);
                request(&source, fixture, &config).1
            })
            .max()
            .unwrap_or_default();

        writeln!(
            out,
            "{:<24} {:>8}us {:>8}us {:>10}us {:>10}us {:>8} {:>11}ms",
            name,
            micros(percentile(&runs, 50)),
            micros(percentile(&runs, 95)),
            micros(percentile(&requests, 50)),
            micros(percentile(&requests, 95)),
            source.distinct_reads(),
            cold.as_millis(),
        )
        .unwrap();
    }
    writeln!(
        out,
        "cold request: wall time of one request when each distinct read costs {} ms",
        ROUND_TRIP.as_millis()
    )
    .unwrap();
}

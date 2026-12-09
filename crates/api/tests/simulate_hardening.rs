#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::sync::Arc;

use alloy_primitives::{Address, B256, Bytes, address, b256};
use axum::http::StatusCode;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use common::{Protected, Setup};
use serde_json::{Value, json};
use vigil_api::chain::FixtureChain;
use vigil_api::lookup::FixtureSourcify;
use vigil_api::store::SourceMatch;
use vigil_core::signed_response::Binding;
use vigil_simulator::Fixture;

const APPROVE_MAX: &str =
    include_str!("../../simulator/tests/fixtures/erc20_approve_max_via_proxy.json");
const ERC20_TRANSFER: &str = include_str!("../../simulator/tests/fixtures/erc20_transfer.json");
const READS_TIMESTAMP: &str = include_str!("../../simulator/tests/fixtures/reads_timestamp.json");
const ETH_TRANSFER: &str = include_str!("../../simulator/tests/fixtures/eth_transfer.json");

const SENDER: Address = address!("00000000000000000000000000000000000a11ce");
const PROXY: Address = address!("0000000000000000000000000000000000009090");
const IMPLEMENTATION: Address = address!("000000000000000000000000000000000000beef");
const SPENDER: Address = address!("000000000000000000000000000000000000c0de");
const CLOCK: Address = address!("000000000000000000000000000000000000c10c");
const SLOT: B256 = b256!("360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc");
/// Block number of every fixture here.
const HEAD: u64 = 0x0140_6f40;

fn eip1559(chain_id: u64, gas_limit: u64, to: Address, value: u128, data: &[u8]) -> Vec<u8> {
    use alloy_rlp::{Encodable, Header};
    let mut payload = Vec::new();
    chain_id.encode(&mut payload);
    7_u64.encode(&mut payload);
    // A tip and headroom over the fixtures' 10 gwei base fee, as a wallet would sign.
    1_000_000_000_u64.encode(&mut payload);
    20_000_000_000_u64.encode(&mut payload);
    gas_limit.encode(&mut payload);
    to.as_slice().encode(&mut payload);
    value.encode(&mut payload);
    data.encode(&mut payload);
    payload.push(0xc0);
    let mut raw = vec![0x02];
    Header {
        list: true,
        payload_length: payload.len(),
    }
    .encode(&mut raw);
    raw.extend(payload);
    raw
}

fn request(raw: &[u8], intent: Option<Value>) -> Protected {
    let mut body = json!({
        "chain_id": "1",
        "from": format!("{SENDER:#x}"),
        "tx": URL_SAFE_NO_PAD.encode(raw),
    });
    if let Some(intent) = intent {
        body["intent"] = intent;
    }
    Protected::post("/v1/simulate", &body.to_string())
}

async fn simulate(app: &axum::Router, request: &Protected) -> (StatusCode, Value) {
    common::call_bound(
        app,
        request,
        Binding::Chain {
            chain_id: 1,
            min_block: HEAD,
        },
    )
    .await
}

/// Contracts old enough to be established: block N is 12 seconds after block N-1 and the
/// fixture's head is the present.
fn old_chain(state: Fixture) -> FixtureChain {
    let genesis = common::now() - HEAD * 12;
    FixtureChain::new()
        .with_head(1, HEAD)
        .with_clock(1, genesis, 12)
        .with_state(1, state)
}

#[tokio::test]
async fn an_unlimited_approval_names_the_proxy_to_recheck_and_judges_the_parties() {
    let state = common::at_present(APPROVE_MAX);
    let chain = old_chain(state)
        .with_code(1, PROXY, 10, Bytes::from_static(&[0x60]))
        .with_code(1, SPENDER, 10, Bytes::from_static(&[0x60]))
        .with_storage(1, PROXY, SLOT, IMPLEMENTATION.into_word());
    let sourcify = FixtureSourcify::new()
        .with(1, PROXY, SourceMatch::Full)
        .with(1, SPENDER, SourceMatch::Full);
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            sourcify: Arc::new(sourcify),
            ..Setup::default()
        },
    )
    .await;
    let data = alloy_primitives::hex::decode(
        "095ea7b3000000000000000000000000000000000000000000000000000000000000c0deffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
    )
    .unwrap();
    let raw = eip1559(1, 100_000, PROXY, 0, &data);

    let (status, body) = simulate(&app, &request(&raw, None)).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "success");
    assert_eq!(
        body["implementations"],
        json!([{
            "kind": "proxy",
            "proxy": PROXY.to_checksum(None),
            "implementation": IMPLEMENTATION.to_checksum(None),
        }])
    );
    // The spender is verified and old, so the amount is the only thing wrong with the
    // approval; the called token is an upgradeable proxy.
    assert_eq!(
        body["risk_reasons"],
        json!(["unlimited_approval", "upgradeable_contract"])
    );
}

#[tokio::test]
async fn a_spender_that_is_a_wallet_or_unread_is_never_called_trusted() {
    let state = common::at_present(APPROVE_MAX);
    let data = alloy_primitives::hex::decode(
        "095ea7b3000000000000000000000000000000000000000000000000000000000000c0de0000000000000000000000000000000000000000000000000000000000000005",
    )
    .unwrap();
    let raw = eip1559(1, 100_000, PROXY, 0, &data);
    let backend = common::start_migrated().await;
    let chain = old_chain(state)
        .with_code(1, PROXY, 10, Bytes::from_static(&[0x60]))
        .with_code(1, SPENDER, 10, Bytes::from_static(&[0x60]));
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            sourcify: Arc::new(FixtureSourcify::new().down()),
            ..Setup::default()
        },
    )
    .await;

    let (_, body) = simulate(&app, &request(&raw, None)).await;

    let reasons = body["risk_reasons"].as_array().unwrap();
    assert!(reasons.contains(&json!("spender_unknown")), "{body}");
    assert!(reasons.contains(&json!("risk_incomplete")), "{body}");
}

/// Sends the call's value back to the caller, then stops: the branch that moves nothing net.
const REFUND: [u8; 10] = [0x5f, 0x5f, 0x5f, 0x5f, 0x34, 0x33, 0x5a, 0xf1, 0x50, 0x00];

/// `if (block.number > threshold) refund; else keep the value`. The sender pays at or before
/// the threshold and pays nothing after it, so the two runs differ in what they move.
fn gated_on_block_number(threshold: u64) -> Vec<u8> {
    let mut code = vec![0x43, 0x63];
    code.extend(u32::try_from(threshold).unwrap().to_be_bytes());
    code.extend([0x10, 0x60, 0x0b, 0x57, 0x00, 0x5b]);
    code.extend(REFUND);
    code
}

fn clock_with(code: &[u8]) -> Fixture {
    let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
    doc["block"]["timestamp"] = Value::from(format!("{:#x}", common::now()));
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] =
        Value::from(format!("0x{}", alloy_primitives::hex::encode(code)));
    Fixture::from_json(&doc.to_string()).unwrap()
}

async fn gated(threshold: u64) -> Value {
    let chain = old_chain(clock_with(&gated_on_block_number(threshold))).with_code(
        1,
        CLOCK,
        10,
        Bytes::from_static(&[0x60]),
    );
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            sourcify: Arc::new(FixtureSourcify::new().with(1, CLOCK, SourceMatch::Full)),
            ..Setup::default()
        },
    )
    .await;
    let raw = eip1559(1, 100_000, CLOCK, 1, &[]);
    let (status, body) = simulate(&app, &request(&raw, None)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

#[tokio::test]
async fn a_contract_that_behaves_differently_later_is_flagged() {
    // Fine at the next block, reverts fifty blocks on.
    let body = gated(HEAD + 10).await;
    assert_eq!(body["status"], "success");
    assert_eq!(body["risk_reasons"], json!(["env_opcode_on_value_path"]));
}

#[tokio::test]
async fn the_transaction_runs_one_block_after_the_head_and_a_stable_contract_is_not_flagged() {
    // Refunds for any block above the head's number, so the first run being at head + 1 is
    // what makes the sender pay nothing.
    let at_next = gated(HEAD).await;
    assert_eq!(at_next["status"], "success");
    assert_eq!(at_next["deltas"], json!([]), "{at_next}");
    let stable = gated(HEAD + 1_000).await;
    assert_eq!(stable["status"], "success");
    assert_eq!(stable["risk_reasons"], json!([]));
}

/// `if (block.number > threshold) keep the value; else refund`: nothing moves in the first run
/// and the sender pays in a later one.
#[tokio::test]
async fn a_contract_that_moves_value_only_in_a_later_block_is_flagged() {
    let mut code = vec![0x43, 0x63];
    code.extend(u32::try_from(HEAD + 10).unwrap().to_be_bytes());
    code.extend([0x10, 0x60, 0x14, 0x57]);
    code.extend(REFUND);
    code.extend([0x5b, 0x00]);

    let body = simulate_verified_contract(&code, 1, &[], |_| {}).await;

    assert_eq!(body["status"], "success", "{body}");
    assert_eq!(body["deltas"], json!([]), "{body}");
    assert_eq!(body["risk_reasons"], json!(["env_opcode_on_value_path"]));
}

#[tokio::test]
async fn the_swap_intent_is_compared_with_the_simulation_and_checked_for_shape() {
    let chain = old_chain(common::at_present(ETH_TRANSFER));
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            ..Setup::default()
        },
    )
    .await;
    let recipient = address!("0000000000000000000000000000000000000b0b");
    let raw = eip1559(1, 21_000, recipient, 1_000_000_000_000_000_000, &[]);
    let token = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";

    // The simulation sends one ether away and gets nothing back, which is no swap.
    let swap = json!({
        "kind": "swap", "sell": "native", "sell_amount": "1000000000000000000",
        "buy": token, "buy_min": "5",
    });
    let (status, body) = simulate(&app, &request(&raw, Some(swap))).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["risk_reasons"], json!(["intent_mismatch"]));

    let without_min = json!({
        "kind": "swap", "sell": "native", "sell_amount": "1000000000000000000", "buy": token,
    });
    let (status, _) = simulate(&app, &request(&raw, Some(without_min))).await;
    assert_eq!(status, StatusCode::OK);

    for bad in [
        json!({"kind": "swap", "sell": "native", "buy": token}),
        json!({"kind": "swap", "sell": "native", "sell_amount": "1", "buy": token, "to": token}),
        json!({"kind": "swap", "sell": "eth", "sell_amount": "1", "buy": token}),
        json!({"kind": "swap", "sell": "native", "sell_amount": "01", "buy": token}),
        json!({"kind": "send", "asset": "native", "to": token, "amount": "1", "sell": "native"}),
    ] {
        let (status, body) = simulate(&app, &request(&raw, Some(bad.clone()))).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad} {body}");
    }
}

#[tokio::test]
async fn a_plain_send_and_a_token_transfer_look_the_same_in_every_rerun() {
    // Each re-run has its own producer, randomness and block hashes. Neither transaction reads
    // any of them, so neither may be flagged for differing.
    let token = address!("0000000000000000000000000000000000007070");
    let recipient = address!("0000000000000000000000000000000000000b0b");
    let transfer = alloy_primitives::hex::decode(
        "a9059cbb0000000000000000000000000000000000000000000000000000000000000b0b00000000000000000000000000000000000000000000000d8d726b7177a80000",
    )
    .unwrap();
    let backend = common::start_migrated().await;
    for (fixture, raw) in [
        (
            ETH_TRANSFER,
            eip1559(1, 21_000, recipient, 1_000_000_000_000_000_000, &[]),
        ),
        (ERC20_TRANSFER, eip1559(1, 100_000, token, 0, &transfer)),
    ] {
        let app = common::app_with(
            &backend,
            Setup {
                chain: Arc::new(old_chain(common::at_present(fixture))),
                ..Setup::default()
            },
        )
        .await;

        let (status, body) = simulate(&app, &request(&raw, None)).await;

        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"], "success", "{body}");
        assert_eq!(body["risk_reasons"], json!([]), "{body}");
    }
}

async fn simulate_with_head_off_by(offset_secs: i64) -> (StatusCode, Value) {
    let mut doc: Value = serde_json::from_str(ETH_TRANSFER).unwrap();
    let stamped = common::now().saturating_add_signed(offset_secs);
    doc["block"]["timestamp"] = Value::from(format!("{stamped:#x}"));
    let state = Fixture::from_json(&doc.to_string()).unwrap();
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(old_chain(state)),
            ..Setup::default()
        },
    )
    .await;
    let recipient = address!("0000000000000000000000000000000000000b0b");
    let raw = eip1559(1, 21_000, recipient, 1, &[]);
    simulate(&app, &request(&raw, None)).await
}

#[tokio::test]
async fn a_head_from_the_future_is_not_simulated() {
    let (status, body) = simulate_with_head_off_by(3_600).await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
    assert_eq!(body["error"]["code"], "unavailable", "{body}");
}

#[tokio::test]
async fn a_head_a_few_seconds_either_side_of_now_is_simulated() {
    for offset in [-30, 30] {
        let (status, body) = simulate_with_head_off_by(offset).await;

        assert_eq!(status, StatusCode::OK, "{offset}: {body}");
    }
}

#[tokio::test]
async fn a_head_just_past_the_limit_either_side_is_not_simulated() {
    for offset in [-90, 90] {
        let (status, body) = simulate_with_head_off_by(offset).await;

        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{offset}: {body}");
    }
}

/// Runs `code` as an old, verified contract at the head's address `CLOCK`, called with `data`.
async fn simulate_verified_contract(
    code: &[u8],
    value: u128,
    data: &[u8],
    edit: impl FnOnce(&mut Value),
) -> Value {
    let mut doc: Value = serde_json::from_str(READS_TIMESTAMP).unwrap();
    doc["block"]["timestamp"] = Value::from(format!("{:#x}", common::now()));
    doc["accounts"][CLOCK.to_string().to_lowercase()]["code"] =
        Value::from(format!("0x{}", alloy_primitives::hex::encode(code)));
    edit(&mut doc);
    let chain = old_chain(Fixture::from_json(&doc.to_string()).unwrap()).with_code(
        1,
        CLOCK,
        10,
        Bytes::copy_from_slice(code),
    );
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            sourcify: Arc::new(FixtureSourcify::new().with(1, CLOCK, SourceMatch::Full)),
            ..Setup::default()
        },
    )
    .await;
    let raw = eip1559(1, 100_000, CLOCK, value, data);
    let (status, body) = simulate(&app, &request(&raw, None)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body
}

/// `if (block.timestamp > deadline) revert` with the deadline in the call data: what every
/// swap router does. A verified router that has been on chain for a year reads the clock for
/// this and nothing else, whatever deadline the user's wallet picks.
fn deadline_check() -> Vec<u8> {
    vec![
        0x5f, 0x35, 0x42, 0x11, 0x60, 0x08, 0x57, 0x00, 0x5b, 0x5f, 0x5f, 0xfd,
    ]
}

fn deadline_word(seconds_from_now: u64) -> [u8; 32] {
    let mut word = [0_u8; 32];
    word[24..].copy_from_slice(&(common::now() + seconds_from_now).to_be_bytes());
    word
}

#[tokio::test]
async fn a_swap_through_a_verified_aged_router_is_not_flagged_for_its_deadline() {
    for minutes in [1, 10, 20, 30, 60] {
        let deadline = deadline_word(minutes * 60);

        let body = simulate_verified_contract(&deadline_check(), 0, &deadline, |_| {}).await;

        assert_eq!(body["status"], "success", "{minutes} minutes: {body}");
        assert_eq!(
            body["risk_reasons"],
            json!([]),
            "a {minutes} minute deadline on an established router was flagged: {body}"
        );
    }
}

/// Reads the made-up block producer of a re-run: `BALANCE(COINBASE)`, dropped.
#[tokio::test]
async fn the_made_up_producer_of_a_rerun_is_answered_without_asking_the_node() {
    let body = simulate_verified_contract(&[0x41, 0x31, 0x50, 0x00], 0, &[], |_| {}).await;

    assert_eq!(body["status"], "success", "{body}");
    assert_eq!(body["risk_reasons"], json!([]), "{body}");
}

/// `if (blockhash(HEAD) & 1) refund; else keep the value`. The head's hash is even, so the
/// sender pays in the first run; a re-run with another hash pays nothing, which shows what a
/// contract keyed on hashes would do.
#[tokio::test]
async fn a_contract_keyed_on_a_block_hash_is_shown_to_differ_between_runs() {
    let mut code = vec![0x63];
    code.extend(u32::try_from(HEAD).unwrap().to_be_bytes());
    code.extend([0x40, 0x60, 0x01, 0x16, 0x60, 0x0d, 0x57, 0x00, 0x5b]);
    code.extend(REFUND);

    let body = simulate_verified_contract(&code, 1, &[], |doc| {
        doc["block_hashes"] = json!({ format!("{HEAD:#x}"): format!("0x{:064x}", 2) });
    })
    .await;

    assert_eq!(body["status"], "success", "{body}");
    assert_eq!(
        body["risk_reasons"],
        json!(["env_opcode_on_value_path"]),
        "{body}"
    );
}

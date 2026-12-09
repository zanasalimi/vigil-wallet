//! Attacks on the backend's own defences: the shared rate-limit budget, and simulations that a
//! contract can tell apart from the transaction the chain will actually run.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::net::SocketAddr;
use std::sync::Arc;

use alloy_primitives::{Address, B256, Bytes, address, b256};
use alloy_rlp::{Encodable, Header};
use axum::Router;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{HeaderValue, StatusCode};
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use common::{Protected, Setup};
use serde_json::{Value, json};
use vigil_api::chain::FixtureChain;
use vigil_api::lookup::FixtureSourcify;
use vigil_api::store::SourceMatch;
use vigil_core::request::{POW_LEN, encode_pow, verify_pow};
use vigil_core::signed_response::Binding;
use vigil_simulator::Fixture;

const READS_TIMESTAMP: &str = include_str!("../../simulator/tests/fixtures/reads_timestamp.json");
const ETH_TRANSFER: &str = include_str!("../../simulator/tests/fixtures/eth_transfer.json");

const SENDER: Address = address!("00000000000000000000000000000000000a11ce");
const RECIPIENT: Address = address!("0000000000000000000000000000000000000b0b");
const CLOCK: Address = address!("000000000000000000000000000000000000c10c");
const DELEGATE: Address = address!("000000000000000000000000000000000000beef");
const TRANSFER_TOPIC: B256 =
    b256!("ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef");
/// Block number of every fixture here.
const HEAD: u64 = 0x0140_6f40;
const ONE_ETHER: u128 = 1_000_000_000_000_000_000;
const GWEI: u64 = 1_000_000_000;

struct Fees {
    priority: u64,
    max: u64,
}

/// What a wallet signs on mainnet today: a tip above zero and headroom over the base fee.
const REALISTIC: Fees = Fees {
    priority: 2 * GWEI,
    max: 100 * GWEI,
};

fn encoded<T: Encodable + ?Sized>(value: &T) -> Vec<u8> {
    let mut out = Vec::new();
    value.encode(&mut out);
    out
}

fn list(items: &[Vec<u8>]) -> Vec<u8> {
    let payload = items.concat();
    let mut out = Vec::new();
    Header {
        list: true,
        payload_length: payload.len(),
    }
    .encode(&mut out);
    out.extend(payload);
    out
}

/// An unsigned EIP-1559 transaction from `SENDER`'s point of view.
fn eip1559(
    gas_limit: u64,
    to: Address,
    value: u128,
    data: &[u8],
    fees: &Fees,
    access_list: &[(Address, Vec<B256>)],
) -> Vec<u8> {
    let entries: Vec<Vec<u8>> = access_list
        .iter()
        .map(|(address, keys)| {
            let keys: Vec<Vec<u8>> = keys.iter().map(|key| encoded(key.as_slice())).collect();
            list(&[encoded(address.as_slice()), list(&keys)])
        })
        .collect();
    let payload = list(&[
        encoded(&1_u64),
        encoded(&7_u64),
        encoded(&fees.priority),
        encoded(&fees.max),
        encoded(&gas_limit),
        encoded(to.as_slice()),
        encoded(&value),
        encoded(data),
        list(&entries),
    ]);
    let mut raw = vec![0x02];
    raw.extend(payload);
    raw
}

fn simulate_request(raw: &[u8]) -> Protected {
    let body = json!({
        "chain_id": "1",
        "from": format!("{SENDER:#x}"),
        "tx": URL_SAFE_NO_PAD.encode(raw),
    });
    Protected::post("/v1/simulate", &body.to_string())
}

async fn simulate(app: &Router, raw: &[u8]) -> (StatusCode, Value) {
    common::call_bound(
        app,
        &simulate_request(raw),
        Binding::Chain {
            chain_id: 1,
            min_block: HEAD,
        },
    )
    .await
}

/// A pinned state whose head is the present, so freshness is never the reason for an answer.
fn fixture(json: &str, edit: impl FnOnce(&mut Value)) -> Fixture {
    let mut doc: Value = serde_json::from_str(json).unwrap();
    doc["block"]["timestamp"] = Value::from(format!("{:#x}", common::now()));
    edit(&mut doc);
    Fixture::from_json(&doc.to_string()).unwrap()
}

fn with_code(doc: &mut Value, account: Address, code: &[u8]) {
    doc["accounts"][account.to_string().to_lowercase()] = json!({
        "balance": "0x0",
        "code": format!("0x{}", alloy_primitives::hex::encode(code)),
        "nonce": "0x1",
        // A fixture answers only the slots it lists; the proxy check reads the second.
        "storage": {
            "0x0000000000000000000000000000000000000000000000000000000000000000": "0x0",
            "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc": "0x0",
        },
    });
}

/// Contracts old enough to be established: block N is 12 seconds after block N-1 and the
/// head is the present.
fn old_chain(state: Fixture) -> FixtureChain {
    let genesis = common::now() - HEAD * 12;
    FixtureChain::new()
        .with_head(1, HEAD)
        .with_clock(1, genesis, 12)
        .with_state(1, state)
}

async fn app_on(
    backend: &common::Backend,
    chain: FixtureChain,
    sourcify: FixtureSourcify,
) -> Router {
    common::app_with(
        backend,
        Setup {
            chain: Arc::new(chain),
            sourcify: Arc::new(sourcify),
            ..Setup::default()
        },
    )
    .await
}

fn reasons(body: &Value) -> Vec<String> {
    body["risk_reasons"]
        .as_array()
        .unwrap()
        .iter()
        .map(|reason| reason.as_str().unwrap().to_owned())
        .collect()
}

fn shows_native_loss(body: &Value, amount: u128) -> bool {
    body["deltas"]
        .as_array()
        .unwrap()
        .iter()
        .any(|delta| delta["standard"] == "native" && delta["amount"] == format!("-{amount}"))
}

// --- Rate limits -------------------------------------------------------------------------

fn peer(ip: &str) -> SocketAddr {
    format!("{ip}:40000").parse().unwrap()
}

/// The request with a proof of work that does not meet the difficulty, which costs the sender
/// nothing to produce.
fn unsolved(request: &Protected) -> axum::http::Request<axum::body::Body> {
    let hash = request.hash();
    let failing = (0_u64..)
        .map(u64::to_be_bytes)
        .find(|pow: &[u8; POW_LEN]| !verify_pow(&hash, pow, common::TEST_DIFFICULTY))
        .unwrap();
    let mut built = request.build();
    built.headers_mut().insert(
        "vigil-pow",
        HeaderValue::from_str(&encode_pow(&failing)).unwrap(),
    );
    built
}

/// The global cap exists so the server can afford its upstream calls. Requests that never get
/// that far, because their sender is over its own limit or never solved the proof of work,
/// must not spend it, or one client turns the cap into an outage for everyone.
#[tokio::test]
async fn one_client_cannot_spend_everyone_elses_simulation_budget_without_proof_of_work() {
    let backend = common::start_migrated().await;
    let state = common::state(&backend).await;
    let attacker = vigil_api::router(state.clone()).layer(MockConnectInfo(peer("198.51.100.7")));
    let user = vigil_api::router(state).layer(MockConnectInfo(peer("203.0.113.9")));

    // The simulate route's global figure is 600 a minute; one address sends that many
    // unsolved requests, and is itself limited after the first 30.
    for _ in 0..600 {
        let flood = Protected::post("/v1/simulate", "{}");
        let status = common::send(&attacker, unsolved(&flood)).await.status();
        assert_ne!(status, StatusCode::OK);
    }

    let raw = eip1559(21_000, RECIPIENT, 1, &[], &REALISTIC, &[]);
    let response = common::send(&user, simulate_request(&raw).build()).await;
    let status = response.status();
    let body = common::json_body(response).await;
    assert_ne!(
        body["error"]["code"], "rate_limited",
        "a different client was refused with {status}: {body}"
    );
}

// --- Simulation evasion ------------------------------------------------------------------

/// `if (tx.gasprice == block.basefee) refund msg.value to the caller; else keep it`.
///
/// A real transaction pays a tip, so the price is above the base fee and the value is kept.
/// A simulation that prices the transaction at exactly the base fee sees the refund.
const GAS_PRICE_TELL: [u8; 18] = [
    0x3a, 0x48, 0x14, 0x60, 0x07, 0x57, 0x00, // GASPRICE BASEFEE EQ PUSH1 7 JUMPI STOP
    0x5b, 0x5f, 0x5f, 0x5f, 0x5f, 0x34, 0x33, 0x5a, 0xf1, 0x50,
    0x00, // JUMPDEST, CALL(gas, caller, callvalue, 0, 0, 0, 0), POP, STOP
];

#[tokio::test]
async fn a_contract_that_keeps_the_value_only_when_a_tip_is_paid_is_not_shown_safe() {
    let state = fixture(READS_TIMESTAMP, |doc| {
        with_code(doc, CLOCK, &GAS_PRICE_TELL);
    });
    let chain = old_chain(state).with_code(1, CLOCK, 10, Bytes::from_static(&GAS_PRICE_TELL));
    let backend = common::start_migrated().await;
    let app = app_on(
        &backend,
        chain,
        FixtureSourcify::new().with(1, CLOCK, SourceMatch::Full),
    )
    .await;
    let raw = eip1559(100_000, CLOCK, ONE_ETHER, &[], &REALISTIC, &[]);

    let (status, body) = simulate(&app, &raw).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(
        shows_native_loss(&body, ONE_ETHER)
            || reasons(&body).contains(&"env_opcode_on_value_path".to_owned()),
        "the chain keeps one ether, the signed answer shows neither the loss nor a warning: {body}"
    );
}

/// `if (block.number % 7 == 1) stop; else emit Transfer(caller -> 0xdead, 100)`.
///
/// The simulation runs at the head plus one and again at the head plus fifty. Those differ by
/// forty-nine, so for a modulus of seven (or forty-nine) both runs land on the same residue and
/// take the quiet branch, while six blocks in seven on chain take the other one.
fn quiet_one_block_in_seven() -> Vec<u8> {
    let mut code = vec![
        0x43, 0x60, 0x07, 0x90, 0x06, // NUMBER % 7
        0x60, 0x01, 0x14, 0x60, 0x39, 0x57, // == 1 ? jump 57
        0x60, 0x64, 0x5f, 0x52, // mstore(0, 100)
        0x61, 0xde, 0xad, // topic 2: 0xdead
        0x33, // topic 1: caller
        0x7f, // topic 0: Transfer
    ];
    code.extend_from_slice(TRANSFER_TOPIC.as_slice());
    code.extend([0x60, 0x20, 0x5f, 0xa3, 0x00, 0x5b, 0x00]); // LOG3(0, 32) STOP JUMPDEST STOP
    assert_eq!(code[57], 0x5b);
    code
}

#[tokio::test]
async fn a_contract_that_moves_tokens_on_six_blocks_in_seven_is_flagged() {
    assert_eq!((HEAD + 1) % 7, 1);
    assert_eq!((HEAD + 50) % 7, 1);
    let code = quiet_one_block_in_seven();
    let state = fixture(READS_TIMESTAMP, |doc| with_code(doc, CLOCK, &code));
    let chain = old_chain(state).with_code(1, CLOCK, 10, Bytes::from(code.clone()));
    let backend = common::start_migrated().await;
    let app = app_on(
        &backend,
        chain,
        FixtureSourcify::new().with(1, CLOCK, SourceMatch::Full),
    )
    .await;
    let raw = eip1559(100_000, CLOCK, 0, &[], &REALISTIC, &[]);

    let (status, body) = simulate(&app, &raw).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "success", "{body}");
    assert!(
        reasons(&body).contains(&"env_opcode_on_value_path".to_owned()),
        "a branch on the block number decides whether tokens move, and nothing says so: {body}"
    );
}

/// Every warm address and slot the signed bytes list changes the gas the chain charges and
/// leaves inside the call, so a contract can pick its branch on gas the simulation never had.
#[tokio::test]
async fn the_access_list_in_the_signed_bytes_is_part_of_the_simulation() {
    let state = fixture(ETH_TRANSFER, |_| {});
    let backend = common::start_migrated().await;
    let app = app_on(&backend, old_chain(state), FixtureSourcify::new()).await;
    let access_list = vec![(RECIPIENT, vec![B256::ZERO])];
    let raw = eip1559(30_000, RECIPIENT, 1, &[], &REALISTIC, &access_list);

    let (status, body) = simulate(&app, &raw).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    // 21,000 for the transfer, 2,400 for the listed address and 1,900 for its key.
    assert_eq!(body["gas_used"], "25300", "{body}");
}

/// An account delegated with EIP-7702 runs its delegate's code for whoever calls it. Judging
/// it as a wallet skips every check a contract would get.
#[tokio::test]
async fn calling_an_account_delegated_to_unverified_code_is_not_judged_as_a_wallet() {
    let mut delegation = vec![0xef, 0x01, 0x00];
    delegation.extend_from_slice(DELEGATE.as_slice());
    let state = fixture(READS_TIMESTAMP, |doc| {
        with_code(doc, CLOCK, &delegation);
        with_code(doc, DELEGATE, &[0x00]);
    });
    let chain = old_chain(state)
        .with_code(1, CLOCK, 10, Bytes::from(delegation.clone()))
        .with_code(1, DELEGATE, HEAD - 1, Bytes::from_static(&[0x00]));
    let backend = common::start_migrated().await;
    // Neither the account nor its delegate has verified source.
    let app = app_on(&backend, chain, FixtureSourcify::new()).await;
    let raw = eip1559(
        100_000,
        CLOCK,
        0,
        &[0x12, 0x34, 0x56, 0x78],
        &REALISTIC,
        &[],
    );

    let (status, body) = simulate(&app, &raw).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "success", "{body}");
    assert!(
        reasons(&body).contains(&"unverified_contract".to_owned()),
        "the code that runs is unverified and a block old, and nothing says so: {body}"
    );
}

/// The app reads the delegation again right before it submits, which needs to be told which
/// contract the account ran when it was simulated.
#[tokio::test]
async fn a_delegated_account_is_returned_with_the_contract_it_ran() {
    let mut delegation = vec![0xef, 0x01, 0x00];
    delegation.extend_from_slice(DELEGATE.as_slice());
    let state = fixture(READS_TIMESTAMP, |doc| {
        with_code(doc, CLOCK, &delegation);
        with_code(doc, DELEGATE, &[0x00]);
    });
    let chain = old_chain(state)
        .with_code(1, CLOCK, 10, Bytes::from(delegation.clone()))
        .with_code(1, DELEGATE, HEAD - 1, Bytes::from_static(&[0x00]));
    let backend = common::start_migrated().await;
    let app = app_on(&backend, chain, FixtureSourcify::new()).await;
    let raw = eip1559(
        100_000,
        CLOCK,
        0,
        &[0x12, 0x34, 0x56, 0x78],
        &REALISTIC,
        &[],
    );

    let (status, body) = simulate(&app, &raw).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(
        body["implementations"],
        json!([{
            "kind": "delegation",
            "proxy": CLOCK.to_checksum(None),
            "implementation": DELEGATE.to_checksum(None),
        }])
    );
}

/// A node that has fallen behind, or one an attacker serves from an old snapshot, answers
/// with a head from the past. The server must not sign a verdict about that state as current.
#[tokio::test]
async fn a_head_an_hour_old_is_not_simulated_and_signed_as_current() {
    let stale = fixture(ETH_TRANSFER, |doc| {
        doc["block"]["timestamp"] = Value::from(format!("{:#x}", common::now() - 3_600));
    });
    let backend = common::start_migrated().await;
    let app = app_on(&backend, old_chain(stale), FixtureSourcify::new()).await;
    let raw = eip1559(21_000, RECIPIENT, 1, &[], &REALISTIC, &[]);

    let (status, body) = simulate(&app, &raw).await;

    assert_ne!(
        status,
        StatusCode::OK,
        "signed a verdict on hour-old state: {body}"
    );
}

/// `CALL(gas, 0xc0ffee ^ ((PREVRANDAO & 1) * (0xc0ffee ^ 0x00dead)), 0, 0, 0, 0, 0)`: the
/// block's randomness picks, without a jump, whether the quiet account or the paying one is
/// called. The fixture's randomness is even, so the run calls the quiet one.
const RANDOMNESS_PICKS_THE_CALL: [u8; 23] = [
    0x5f, 0x5f, 0x5f, 0x5f, 0x5f, 0x44, 0x60, 0x01, 0x16, 0x62, 0xc0, 0x21, 0x43, 0x02, 0x62, 0xc0,
    0xff, 0xee, 0x18, 0x5a, 0xf1, 0x50, 0x00,
];

/// Every run, the later ones included, reuses the head's randomness and block producer, so a
/// contract keyed on either one behaves the same in all of them and on chain does what it
/// likes half the time.
#[tokio::test]
async fn a_contract_keyed_on_block_randomness_is_not_shown_stable() {
    let state = fixture(READS_TIMESTAMP, |doc| {
        with_code(doc, CLOCK, &RANDOMNESS_PICKS_THE_CALL);
    });
    let chain =
        old_chain(state).with_code(1, CLOCK, 10, Bytes::from_static(&RANDOMNESS_PICKS_THE_CALL));
    let backend = common::start_migrated().await;
    let app = app_on(
        &backend,
        chain,
        FixtureSourcify::new().with(1, CLOCK, SourceMatch::Full),
    )
    .await;
    let raw = eip1559(100_000, CLOCK, 0, &[], &REALISTIC, &[]);

    let (status, body) = simulate(&app, &raw).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["status"], "success", "{body}");
    assert!(
        reasons(&body).contains(&"env_opcode_on_value_path".to_owned()),
        "the block randomness picks what is called, and nothing says so: {body}"
    );
}

const SPENDER: Address = address!("000000000000000000000000000000000000c0de");
const APPROVAL_TOPIC: B256 =
    b256!("8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925");

/// `emit Approval(msg.sender, 0xc0de, type(uint256).max)`.
fn approves_everything_to_spender() -> Vec<u8> {
    let mut code = vec![
        0x5f, 0x19, 0x5f, 0x52, // mstore(0, not(0))
        0x61, 0xc0, 0xde, // topic 2: spender
        0x33, // topic 1: caller
        0x7f, // topic 0: Approval
    ];
    code.extend_from_slice(APPROVAL_TOPIC.as_slice());
    code.extend([0x60, 0x20, 0x5f, 0xa3, 0x00]); // LOG3(0, 32) STOP
    code
}

/// A wallet that has delegated with EIP-7702 still signs for itself with its private key, and
/// can re-delegate in any block. An allowance to it is an allowance to a key holder, whatever
/// well-known, verified code it delegates to today.
#[tokio::test]
async fn an_unlimited_approval_to_a_delegated_wallet_is_an_approval_to_a_wallet() {
    let mut delegation = vec![0xef, 0x01, 0x00];
    delegation.extend_from_slice(DELEGATE.as_slice());
    let token = approves_everything_to_spender();
    let state = fixture(READS_TIMESTAMP, |doc| with_code(doc, CLOCK, &token));
    let chain = old_chain(state)
        .with_code(1, CLOCK, 10, Bytes::from(token.clone()))
        .with_code(1, SPENDER, HEAD - 1, Bytes::from(delegation))
        .with_code(1, DELEGATE, 10, Bytes::from_static(&[0x00]));
    let backend = common::start_migrated().await;
    let app = app_on(
        &backend,
        chain,
        FixtureSourcify::new()
            .with(1, CLOCK, SourceMatch::Full)
            .with(1, DELEGATE, SourceMatch::Full),
    )
    .await;
    let raw = eip1559(100_000, CLOCK, 0, &[], &REALISTIC, &[]);

    let (status, body) = simulate(&app, &raw).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["approvals"][0]["spender"], SPENDER.to_checksum(None));
    assert!(
        reasons(&body).contains(&"spender_is_eoa".to_owned()),
        "an unlimited allowance to a key-held account is judged as one to a contract: {body}"
    );
}

/// One host with an ordinary IPv6 allocation holds thousands of /64 networks. Twenty of them,
/// thirty solved requests each, spend the simulate route's whole global figure, and every other
/// user's simulation is then refused, which the app shows as "couldn't check".
#[tokio::test]
async fn one_ipv6_allocation_cannot_lock_every_user_out_of_simulation() {
    let backend = common::start_migrated().await;
    let state = common::state(&backend).await;
    for network in 0..20_u16 {
        let flood = vigil_api::router(state.clone()).layer(MockConnectInfo(peer(&format!(
            "[2001:db8:1:{network:x}::1]"
        ))));
        for _ in 0..30 {
            let request = Protected::post("/v1/simulate", "{}");
            common::send(&flood, request.build()).await;
        }
    }
    let user = vigil_api::router(state).layer(MockConnectInfo(peer("203.0.113.9")));

    let raw = eip1559(21_000, RECIPIENT, 1, &[], &REALISTIC, &[]);
    let response = common::send(&user, simulate_request(&raw).build()).await;
    let status = response.status();
    let body = common::json_body(response).await;

    assert_ne!(
        body["error"]["code"], "rate_limited",
        "a user on another network was refused with {status}: {body}"
    );
}

// --- Rate-limit thresholds ---------------------------------------------------------------

const SIMULATE_PER_IP: usize = 30;
const SIMULATE_GLOBAL: usize = 600;

async fn error_code(router: &Router, request: axum::http::Request<axum::body::Body>) -> String {
    let response = common::send(router, request).await;
    let body = common::json_body(response).await;
    body["error"]["code"]
        .as_str()
        .unwrap_or_default()
        .to_owned()
}

fn solved_simulate() -> axum::http::Request<axum::body::Body> {
    Protected::post("/v1/simulate", "{}").build()
}

fn unsolved_simulate() -> axum::http::Request<axum::body::Body> {
    unsolved(&Protected::post("/v1/simulate", "{}"))
}

fn from_host(state: &vigil_api::AppState, ip: &str) -> Router {
    vigil_api::router(state.clone()).layer(MockConnectInfo(peer(ip)))
}

async fn send_many(router: &Router, count: usize) -> Vec<String> {
    let mut codes = Vec::new();
    for _ in 0..count {
        codes.push(error_code(router, solved_simulate()).await);
    }
    codes
}

/// The per-sender check comes before the proof of work, so a sender that never solves one is
/// still counted and cut off at its own figure, and not a request later.
#[tokio::test]
async fn a_sender_without_proof_of_work_is_cut_off_exactly_at_its_own_limit() {
    let backend = common::start_migrated().await;
    let state = common::state(&backend).await;
    let host = from_host(&state, "198.51.100.7");

    for attempt in 1..=SIMULATE_PER_IP {
        let code = error_code(&host, unsolved_simulate()).await;
        assert_eq!(code, "pow_insufficient", "request {attempt}");
    }

    assert_eq!(error_code(&host, unsolved_simulate()).await, "rate_limited");
}

#[tokio::test]
async fn a_sender_that_pays_is_cut_off_exactly_at_its_own_limit() {
    let backend = common::start_migrated().await;
    let state = common::state(&backend).await;
    let host = from_host(&state, "198.51.100.7");

    let codes = send_many(&host, SIMULATE_PER_IP).await;
    assert!(codes.iter().all(|code| code != "rate_limited"), "{codes:?}");

    assert_eq!(error_code(&host, solved_simulate()).await, "rate_limited");
}

/// A /24 of IPv4 shares four times one host's figure, however its hosts spread the requests,
/// and an IPv4-mapped IPv6 address belongs to the same /24.
#[tokio::test]
async fn an_ipv4_prefix_shares_four_times_one_hosts_limit() {
    let backend = common::start_migrated().await;
    let state = common::state(&backend).await;
    for host in 1..=4 {
        let router = from_host(&state, &format!("203.0.113.{host}"));
        let codes = send_many(&router, SIMULATE_PER_IP).await;
        assert!(codes.iter().all(|code| code != "rate_limited"), "{codes:?}");
    }

    for newcomer in ["203.0.113.5", "203.0.113.250", "[::ffff:203.0.113.9]"] {
        let router = from_host(&state, newcomer);
        assert_eq!(
            error_code(&router, solved_simulate()).await,
            "rate_limited",
            "{newcomer}"
        );
    }
    let next_prefix = from_host(&state, "203.0.114.1");
    assert_ne!(
        error_code(&next_prefix, solved_simulate()).await,
        "rate_limited"
    );
}

/// An IPv6 /48 holds 65,536 networks of a /64 each. Together they get the same four-fold
/// share, and the neighbouring /48 is untouched.
#[tokio::test]
async fn an_ipv6_prefix_shares_four_times_one_networks_limit() {
    let backend = common::start_migrated().await;
    let state = common::state(&backend).await;
    for network in 1..=4 {
        let router = from_host(&state, &format!("[2001:db8:1:{network:x}::1]"));
        let codes = send_many(&router, SIMULATE_PER_IP).await;
        assert!(codes.iter().all(|code| code != "rate_limited"), "{codes:?}");
    }

    for newcomer in ["[2001:db8:1:5::1]", "[2001:db8:1:ffff::1]"] {
        let router = from_host(&state, newcomer);
        assert_eq!(
            error_code(&router, solved_simulate()).await,
            "rate_limited",
            "{newcomer}"
        );
    }
    let neighbour = from_host(&state, "[2001:db8:2:1::1]");
    assert_ne!(
        error_code(&neighbour, solved_simulate()).await,
        "rate_limited"
    );
}

/// Requests that never solve the proof of work do not count against the shared figure, and
/// every request that does is counted: the route's whole figure is available, and not one
/// more.
#[tokio::test]
async fn only_requests_that_solved_the_proof_count_against_the_shared_limit() {
    let backend = common::start_migrated().await;
    let state = common::state(&backend).await;
    for network in 0..28 {
        let router = from_host(&state, &format!("10.1.{network}.1"));
        for _ in 0..25 {
            let code = error_code(&router, unsolved_simulate()).await;
            assert_eq!(code, "pow_insufficient");
        }
    }

    for network in 0..SIMULATE_GLOBAL / SIMULATE_PER_IP {
        let router = from_host(&state, &format!("10.2.{network}.1"));
        let codes = send_many(&router, SIMULATE_PER_IP).await;
        assert!(
            codes.iter().all(|code| code != "rate_limited"),
            "network {network}: {codes:?}"
        );
    }

    let late = from_host(&state, "10.3.0.1");
    assert_eq!(error_code(&late, solved_simulate()).await, "rate_limited");
}

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::sync::Arc;

use alloy_primitives::{Address, B256, Bytes, address, b256};
use axum::http::StatusCode;
use common::{Protected, Setup};
use serde_json::{Value, json};
use vigil_api::chain::FixtureChain;
use vigil_api::lookup::FixtureSourcify;
use vigil_api::store::SourceMatch;
use vigil_core::signed_response::Binding;

const HEAD: u64 = 3_000_000;
const STEP: u64 = 12;
const SLOT: B256 = b256!("360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc");

const OLD: Address = address!("00000000000000000000000000000000000000a1");
const YOUNG: Address = address!("00000000000000000000000000000000000000a2");
const WALLET: Address = address!("00000000000000000000000000000000000000a3");
const PROXY: Address = address!("00000000000000000000000000000000000000a4");
const FRESH: Address = address!("00000000000000000000000000000000000000a6");
const SILENT: Address = address!("00000000000000000000000000000000000000a5");
const USDC: Address = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const IMPLEMENTATION: Address = address!("00000000000000000000000000000000000000b1");

fn code() -> Bytes {
    Bytes::from_static(&[0x60, 0x00, 0x56])
}

/// Block N is `STEP` seconds after block N-1 and the head is the present, so a contract's age
/// follows from the block it first appears in.
fn chain(sourcify_down: bool) -> (Setup, u64) {
    let now = common::now();
    let genesis = now - HEAD * STEP;
    let word = IMPLEMENTATION.into_word();
    let chain = FixtureChain::new()
        .with_head(1, HEAD)
        .with_clock(1, genesis, STEP)
        .with_code(1, OLD, 10, code())
        .with_code(1, YOUNG, HEAD - 100, code())
        .with_code(1, PROXY, 10, code())
        .with_code(1, SILENT, 10, code())
        .with_code(1, FRESH, HEAD - 100, code())
        .with_code(1, USDC, 10, code())
        .with_storage(1, PROXY, SLOT, word)
        .with_storage(1, USDC, SLOT, word);
    let mut sourcify = FixtureSourcify::new()
        .with(1, OLD, SourceMatch::Full)
        .with(1, FRESH, SourceMatch::Full)
        .with(1, PROXY, SourceMatch::Partial)
        .with(1, USDC, SourceMatch::Full);
    if sourcify_down {
        sourcify = sourcify.down();
    }
    (
        Setup {
            chain: Arc::new(chain),
            sourcify: Arc::new(sourcify),
            ..Setup::default()
        },
        now,
    )
}

async fn ask(app: &axum::Router, address: Address, query: &str) -> (StatusCode, Value) {
    let uri = format!("/v1/risk/1/{}{query}", address.to_checksum(None));
    common::call_bound(
        app,
        &Protected::get(&uri),
        Binding::Chain {
            chain_id: 1,
            min_block: HEAD,
        },
    )
    .await
}

#[tokio::test]
async fn an_old_verified_contract_is_safe_and_every_fact_is_reported() {
    let backend = common::start_migrated().await;
    let (setup, _) = chain(false);
    let app = common::app_with(&backend, setup).await;

    let (status, body) = ask(&app, OLD, "").await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["verdict"], "risk");
    assert_eq!(body["chain_id"], "1");
    assert_eq!(body["address"], OLD.to_checksum(None));
    assert_eq!(body["role"], "spender");
    assert_eq!(body["level"], "safe");
    assert_eq!(body["kind"], "contract");
    assert_eq!(body["reasons"], json!([]));
    assert_eq!(body["facts"]["source"], "full");
    assert_eq!(body["facts"]["token_list"], "unlisted");
    assert_eq!(body["facts"]["upgradeable"], false);
    assert_eq!(body["facts"]["implementation"], Value::Null);
    let days = body["facts"]["age_days"].as_u64().unwrap();
    assert!((400..=420).contains(&days), "{days}");
}

#[tokio::test]
async fn a_young_unverified_contract_and_a_wallet_are_judged_by_role() {
    let backend = common::start_migrated().await;
    let (setup, _) = chain(false);
    let app = common::app_with(&backend, setup).await;

    let (_, young) = ask(&app, YOUNG, "").await;
    assert_eq!(young["level"], "caution");
    assert_eq!(young["reasons"], json!(["unverified_contract"]));
    let (_, fresh) = ask(&app, FRESH, "").await;
    assert_eq!(fresh["reasons"], json!(["spender_young"]));
    assert_eq!(young["facts"]["source"], "none");
    assert_eq!(young["facts"]["age_days"], 0);

    let (_, wallet) = ask(&app, WALLET, "").await;
    assert_eq!(wallet["level"], "red");
    assert_eq!(wallet["kind"], "eoa");
    assert_eq!(wallet["reasons"], json!(["spender_is_eoa"]));
    assert_eq!(wallet["facts"]["age_days"], Value::Null);
    assert_eq!(wallet["facts"]["token_list"], "not_a_token");

    // A wallet is an ordinary payee, and a young contract is no worse a call target than its
    // source being unverified.
    let (_, payee) = ask(&app, WALLET, "?role=recipient").await;
    assert_eq!(
        (payee["level"].as_str(), payee["role"].as_str()),
        (Some("safe"), Some("recipient"))
    );
    let (_, target) = ask(&app, YOUNG, "?role=target").await;
    assert_eq!(target["reasons"], json!(["unverified_contract"]));
}

#[tokio::test]
async fn a_fact_that_could_not_be_read_is_incomplete_never_safe() {
    let backend = common::start_migrated().await;
    let (setup, _) = chain(true);
    let app = common::app_with(&backend, setup).await;

    let (status, body) = ask(&app, SILENT, "").await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["level"], "caution");
    assert_eq!(body["facts"]["source"], "unknown");
    let reasons = body["reasons"].as_array().unwrap();
    assert!(reasons.contains(&json!("risk_incomplete")), "{body}");
    assert!(reasons.contains(&json!("spender_unknown")), "{body}");
}

#[tokio::test]
async fn a_proxy_names_its_implementation_unless_it_is_a_listed_token() {
    let backend = common::start_migrated().await;
    let (setup, _) = chain(false);
    let app = common::app_with(&backend, setup).await;

    let (_, proxy) = ask(&app, PROXY, "").await;
    assert_eq!(proxy["facts"]["upgradeable"], true);
    assert_eq!(
        proxy["facts"]["implementation"],
        IMPLEMENTATION.to_checksum(None)
    );
    assert_eq!(proxy["facts"]["source"], "partial");
    assert_eq!(proxy["reasons"], json!(["upgradeable_contract"]));

    let (_, usdc) = ask(&app, USDC, "").await;
    assert_eq!(usdc["facts"]["token_list"], "listed");
    assert_eq!(usdc["facts"]["upgradeable"], true);
    assert_eq!(
        usdc["facts"]["implementation"],
        IMPLEMENTATION.to_checksum(None)
    );
    assert!(!usdc["reasons"].to_string().contains("upgradeable_contract"));
}

#[tokio::test]
async fn a_second_lookup_reads_the_cached_age_and_source() {
    let backend = common::start_migrated().await;
    let (setup, _) = chain(false);
    let app = common::app_with(&backend, setup).await;
    let (_, first) = ask(&app, OLD, "").await;
    let pool = common::api_pool(&backend).await;
    let row = sqlx::query_scalar::<_, i64>(
        "SELECT first_seen_block FROM contract_risk WHERE chain_id = 1",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(row, 10);
    let (_, second) = ask(&app, OLD, "").await;
    assert_eq!(first["facts"], second["facts"]);
}

#[tokio::test]
async fn malformed_requests_are_refused_before_any_lookup() {
    let backend = common::start_migrated().await;
    let (setup, _) = chain(false);
    let app = common::app_with(&backend, setup).await;
    let lower = format!("/v1/risk/1/{:#x}", USDC);
    for uri in [
        lower.as_str(),
        "/v1/risk/1/0x12",
        "/v1/risk/56/0x00000000000000000000000000000000000000a1",
        "/v1/risk/01/0x00000000000000000000000000000000000000a1",
        "/v1/risk/1/0x00000000000000000000000000000000000000a1?role=owner",
    ] {
        let (status, body) = common::call(&app, &Protected::get(uri)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{uri} {body}");
        assert_eq!(body["error"]["code"], "validation_failed");
    }
    let uri = format!("/v1/risk/1/{}?x=1", OLD.to_checksum(None));
    let (status, _) = common::call(&app, &Protected::get(&uri)).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let with_body = Protected::new(
        "GET",
        &format!("/v1/risk/1/{}", OLD.to_checksum(None)),
        Some("{}"),
    );
    let (status, _) = common::call(&app, &with_body).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn without_a_node_the_verdict_is_unavailable() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let uri = format!("/v1/risk/1/{}", OLD.to_checksum(None));
    let (status, body) = common::call(&app, &Protected::get(&uri)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
}

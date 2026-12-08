#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::sync::Arc;
use std::time::Duration;

use alloy_primitives::{Address, B256, Bytes, address, keccak256};
use axum::http::StatusCode;
use common::{Protected, Setup};
use serde_json::{Value, json};
use vigil_api::ScanSettings;
use vigil_api::chain::{ChainLog, FixtureChain};
use vigil_api::lookup::FixtureSourcify;
use vigil_api::store::SourceMatch;
use vigil_core::signed_response::Binding;

const OWNER: Address = address!("1111111111111111111111111111111111111111");
const TOKEN: Address = address!("2222222222222222222222222222222222222222");
const CONTRACT: Address = address!("3333333333333333333333333333333333333333");
const WALLET: Address = address!("4444444444444444444444444444444444444444");
const HEAD: u64 = 10_000;
/// Seconds per block, so the head is 69 days after the first block.
const STEP: u64 = 600;

fn approval(spender: Address, amount: u64, block: u64) -> ChainLog {
    ChainLog {
        address: TOKEN,
        topics: vec![
            keccak256(b"Approval(address,address,uint256)"),
            OWNER.into_word(),
            spender.into_word(),
        ],
        data: Bytes::from(B256::left_padding_from(&amount.to_be_bytes()).to_vec()),
        block_number: block,
        log_index: 0,
        tx_hash: B256::ZERO,
    }
}

fn setup(scan: ScanSettings) -> (Setup, u64) {
    let now = common::now();
    let genesis = now - HEAD * STEP;
    let chain = FixtureChain::new()
        .with_head(1, HEAD)
        .with_clock(1, genesis, STEP)
        .with_code(1, CONTRACT, 10, Bytes::from_static(&[0x60]))
        .with_logs(
            1,
            vec![
                approval(CONTRACT, 5, 500),
                approval(WALLET, 7, 2_500),
                approval(CONTRACT, 9, 9_500),
            ],
        );
    (
        Setup {
            chain: Arc::new(chain),
            sourcify: Arc::new(FixtureSourcify::new().with(1, CONTRACT, SourceMatch::Full)),
            scan,
            ..Setup::default()
        },
        genesis,
    )
}

async fn page(app: &axum::Router, from_block: u64) -> (StatusCode, Value) {
    let body = json!({
        "chain_id": "1",
        "owner": format!("{OWNER:#x}"),
        "from_block": from_block.to_string(),
    })
    .to_string();
    common::call_bound(
        app,
        &Protected::post("/v1/approvals", &body),
        Binding::Chain {
            chain_id: 1,
            min_block: HEAD,
        },
    )
    .await
}

#[tokio::test]
async fn a_scan_that_runs_out_of_time_hands_back_where_it_got_to() {
    let backend = common::start_migrated().await;
    let (setup, _) = setup(ScanSettings {
        chunk_blocks: 1_000,
        budget: Duration::ZERO,
    });
    let app = common::app_with(&backend, setup).await;

    let mut from = 0;
    let mut seen = Vec::new();
    let mut pages = 0;
    loop {
        let (status, body) = page(&app, from).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["head_block"], HEAD.to_string());
        let to: u64 = body["to_block"].as_str().unwrap().parse().unwrap();
        assert_eq!(
            to,
            (from + 999).min(HEAD),
            "one chunk of 1,000 blocks per page: {body}"
        );
        seen.extend(body["approvals"].as_array().unwrap().clone());
        pages += 1;
        if body["has_more"] == false {
            break;
        }
        assert!(to < HEAD);
        from = to + 1;
    }
    assert_eq!(pages, 11);
    let blocks: Vec<&str> = seen
        .iter()
        .map(|a| a["block_number"].as_str().unwrap())
        .collect();
    assert_eq!(blocks, ["500", "2500", "9500"]);
}

#[tokio::test]
async fn one_pass_reads_every_chunk_and_dates_and_judges_each_allowance() {
    let backend = common::start_migrated().await;
    let (setup, genesis) = setup(ScanSettings {
        chunk_blocks: 1_000,
        budget: Duration::from_secs(30),
    });
    let app = common::app_with(&backend, setup).await;

    let (status, body) = page(&app, 0).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["has_more"], false);
    assert_eq!(body["to_block"], HEAD.to_string());
    let approvals = body["approvals"].as_array().unwrap();
    assert_eq!(approvals.len(), 2, "{body}");
    // The later allowance replaces the earlier one for the same spender.
    assert_eq!(approvals[1]["spender"], CONTRACT.to_checksum(None));
    assert_eq!(approvals[1]["amount"], "9");
    // RFC 3339 in UTC sorts as time does, and the fixture chain runs a block every ten minutes.
    let (first, second) = (
        approvals[0]["approved_at"].as_str().unwrap(),
        approvals[1]["approved_at"].as_str().unwrap(),
    );
    assert!(first < second && second.ends_with('Z') && second.len() == 20);
    assert!(genesis > 0);

    let risk = body["risk"].as_array().unwrap();
    let of = |spender: Address| {
        risk.iter()
            .find(|r| r["spender"] == spender.to_checksum(None))
            .unwrap()
    };
    assert_eq!(of(CONTRACT)["level"], "safe");
    assert_eq!(of(CONTRACT)["source"], "full");
    assert_eq!(of(WALLET)["level"], "red");
    assert_eq!(of(WALLET)["kind"], "eoa");
    assert_eq!(of(WALLET)["reasons"], json!(["spender_is_eoa"]));
    assert_eq!(body["risk_complete"], true);
    // Any contract can emit an Approval event, so the row says whether the token is listed.
    assert_eq!(approvals[0]["token_listed"], false);
}

#[tokio::test]
async fn a_token_on_the_reviewed_list_is_marked_listed() {
    let backend = common::start_migrated().await;
    let usdc = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
    let mut log = approval(CONTRACT, 5, 500);
    log.address = usdc;
    let chain = FixtureChain::new()
        .with_head(1, HEAD)
        .with_clock(1, common::now() - HEAD * STEP, STEP)
        .with_logs(1, vec![log, approval(CONTRACT, 6, 600)]);
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            scan: ScanSettings {
                chunk_blocks: 10_000,
                budget: Duration::from_secs(30),
            },
            ..Setup::default()
        },
    )
    .await;

    let (status, body) = page(&app, 0).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    let listed: Vec<(&str, &Value)> = body["approvals"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| (a["token"].as_str().unwrap(), &a["token_listed"]))
        .collect();
    assert!(listed.contains(&(usdc.to_checksum(None).as_str(), &json!(true))));
    assert!(listed.contains(&(TOKEN.to_checksum(None).as_str(), &json!(false))));
}

#[tokio::test]
async fn spenders_past_the_upstream_budget_get_no_risk_and_the_answer_says_so() {
    let backend = common::start_migrated().await;
    let logs: Vec<ChainLog> = (1..=60_u64)
        .map(|n| {
            let spender = Address::left_padding_from(&(0x1000 + n).to_be_bytes());
            approval(spender, 1, n)
        })
        .collect();
    let chain = FixtureChain::new()
        .with_head(1, HEAD)
        .with_clock(1, common::now() - HEAD * STEP, STEP)
        .with_logs(1, logs);
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            scan: ScanSettings {
                chunk_blocks: 10_000,
                budget: Duration::from_secs(30),
            },
            ..Setup::default()
        },
    )
    .await;

    let (status, body) = page(&app, 0).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["approvals"].as_array().unwrap().len(), 60);
    assert_eq!(body["risk"].as_array().unwrap().len(), 40, "{body}");
    assert_eq!(body["risk_complete"], false);
}

#[tokio::test]
async fn an_owner_past_the_head_has_nothing_and_nothing_more() {
    let backend = common::start_migrated().await;
    let (setup, _) = setup(ScanSettings::default());
    let app = common::app_with(&backend, setup).await;

    let (status, body) = page(&app, HEAD + 5).await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["approvals"], json!([]));
    assert_eq!(body["risk"], json!([]));
    assert_eq!(body["risk_complete"], true);
    assert_eq!(body["has_more"], false);
}

async fn page_with_head_off_by(offset_secs: i64) -> (StatusCode, Value) {
    let backend = common::start_migrated().await;
    let genesis = (common::now() - HEAD * STEP).saturating_add_signed(offset_secs);
    let chain = FixtureChain::new()
        .with_head(1, HEAD)
        .with_clock(1, genesis, STEP)
        .with_logs(1, vec![approval(WALLET, 7, 2_500)]);
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            ..Setup::default()
        },
    )
    .await;
    page(&app, 0).await
}

#[tokio::test]
async fn a_head_that_is_not_recent_is_not_scanned_against() {
    let (status, body) = page_with_head_off_by(-3_600).await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
}

#[tokio::test]
async fn a_head_from_the_future_is_not_scanned_against() {
    let (status, body) = page_with_head_off_by(3_600).await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{body}");
}

#[tokio::test]
async fn a_head_a_few_seconds_either_side_of_now_is_scanned_against() {
    for offset in [-30, 30] {
        let (status, body) = page_with_head_off_by(offset).await;

        assert_eq!(status, StatusCode::OK, "{offset}: {body}");
    }
}

#[tokio::test]
async fn a_head_just_past_the_limit_either_side_is_not_scanned_against() {
    for offset in [-90, 90] {
        let (status, body) = page_with_head_off_by(offset).await;

        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE, "{offset}: {body}");
    }
}

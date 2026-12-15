#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::sync::Arc;

use alloy_primitives::{Address, B256, Bytes, U256, address, keccak256};
use axum::http::StatusCode;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use common::{Protected, Setup};
use serde_json::{Value, json};
use vigil_api::chain::{BoxFuture, ChainLog, FixtureChain};
use vigil_api::prices::{HistoryPoint, PriceEntry, PriceError, PriceSource, Range};
use vigil_core::signed_response::Binding;

const ETH_TRANSFER: &str = include_str!("../../simulator/tests/fixtures/eth_transfer.json");
const SENDER: Address = address!("00000000000000000000000000000000000a11ce");
const RECIPIENT: Address = address!("0000000000000000000000000000000000000b0b");

/// An unsigned EIP-1559 transaction, as the app sends it for simulation.
fn eip1559(chain_id: u64, gas_limit: u64, to: Address, value: u128) -> Vec<u8> {
    use alloy_rlp::{Encodable, Header};
    let mut payload = Vec::new();
    chain_id.encode(&mut payload);
    7_u64.encode(&mut payload);
    // A tip and headroom over the fixture's 10 gwei base fee, as a wallet would sign.
    1_000_000_000_u64.encode(&mut payload);
    20_000_000_000_u64.encode(&mut payload);
    gas_limit.encode(&mut payload);
    to.as_slice().encode(&mut payload);
    value.encode(&mut payload);
    Vec::<u8>::new().as_slice().encode(&mut payload);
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

fn chain_with_transfer() -> Arc<FixtureChain> {
    let state = common::at_present(ETH_TRANSFER);
    Arc::new(FixtureChain::new().with_state(1, state))
}

fn simulate_body(chain_id: u64, raw: &[u8]) -> String {
    json!({
        "chain_id": chain_id.to_string(),
        "from": format!("{SENDER:#x}"),
        "tx": URL_SAFE_NO_PAD.encode(raw),
    })
    .to_string()
}

#[tokio::test]
async fn simulate_runs_the_exact_bytes_and_binds_the_answer_to_the_block() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: chain_with_transfer(),
            ..Setup::default()
        },
    )
    .await;
    let raw = eip1559(1, 21_000, RECIPIENT, 1_000_000_000_000_000_000);
    let request = Protected::post("/v1/simulate", &simulate_body(1, &raw));

    let (status, body) = common::call_bound(
        &app,
        &request,
        Binding::Chain {
            chain_id: 1,
            min_block: 0x0140_6f40,
        },
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["verdict"], "simulation");
    assert_eq!(body["status"], "success");
    let digest =
        vigil_core::digest::signing_digest(vigil_core::digest::SigningKind::Transaction, 1, &raw);
    let expected: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    assert_eq!(body["digest"], expected);
    assert_eq!(body["gas_used"], "21000");
    assert_eq!(body["risk_reasons"], json!([]));
}

#[tokio::test]
async fn simulate_flags_a_send_that_is_not_the_one_the_user_intended() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: chain_with_transfer(),
            ..Setup::default()
        },
    )
    .await;
    let raw = eip1559(1, 21_000, RECIPIENT, 1_000_000_000_000_000_000);
    let intent = |to: &str, amount: &str| {
        json!({
            "chain_id": "1",
            "from": format!("{SENDER:#x}"),
            "tx": URL_SAFE_NO_PAD.encode(&raw),
            "intent": {"kind": "send", "asset": "native", "to": to, "amount": amount},
        })
        .to_string()
    };
    let recipient = format!("{RECIPIENT:#x}");
    let ask = |body: String| {
        let app = app.clone();
        async move {
            let binding = Binding::Chain {
                chain_id: 1,
                min_block: 0x0140_6f40,
            };
            common::call_bound(&app, &Protected::post("/v1/simulate", &body), binding).await
        }
    };

    let (status, same) = ask(intent(&recipient, "1000000000000000000")).await;
    assert_eq!(status, StatusCode::OK, "{same}");
    assert_eq!(same["risk_reasons"], json!([]));

    let (_, other_amount) = ask(intent(&recipient, "1")).await;
    assert_eq!(other_amount["risk_reasons"], json!(["intent_mismatch"]));

    let (_, other_recipient) = ask(intent(&format!("{SENDER:#x}"), "1000000000000000000")).await;
    assert_eq!(other_recipient["risk_reasons"], json!(["intent_mismatch"]));

    for bad in [
        json!({"kind": "swap", "amount": "1"}),
        json!({"kind": "send", "asset": "native", "to": recipient, "amount": "01"}),
        json!({"kind": "send", "asset": "native", "amount": "1"}),
    ] {
        let body = json!({
            "chain_id": "1",
            "from": format!("{SENDER:#x}"),
            "tx": URL_SAFE_NO_PAD.encode(&raw),
            "intent": bad,
        })
        .to_string();
        let (status, answer) = ask(body).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{answer}");
    }
}

#[tokio::test]
async fn simulate_refuses_a_transaction_for_another_chain_and_malformed_input() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: chain_with_transfer(),
            ..Setup::default()
        },
    )
    .await;
    let raw = eip1559(5, 21_000, RECIPIENT, 1);
    for body in [
        simulate_body(1, &raw),
        r#"{"chain_id":"1","from":"0x00000000000000000000000000000000000a11ce","tx":"!!"}"#
            .to_owned(),
        r#"{"chain_id":"56","from":"0x00000000000000000000000000000000000a11ce","tx":"AA"}"#
            .to_owned(),
        r#"{"chain_id":"1","from":"0xnope","tx":"AA"}"#.to_owned(),
        r#"{"chain_id":"1"}"#.to_owned(),
    ] {
        let (status, answer) = common::call(&app, &Protected::post("/v1/simulate", &body)).await;
        assert_eq!(
            status,
            StatusCode::UNPROCESSABLE_ENTITY,
            "{body} -> {answer}"
        );
        assert_eq!(answer["error"]["code"], "validation_failed");
    }
}

#[tokio::test]
async fn simulate_refuses_unknown_fields_as_a_malformed_body() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let body = r#"{"chain_id":"1","from":"0x00000000000000000000000000000000000a11ce","tx":"AA","extra":1}"#;

    let (status, answer) = common::call(&app, &Protected::post("/v1/simulate", body)).await;

    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(answer["error"]["code"], "bad_request");
}

#[tokio::test]
async fn simulate_without_a_node_is_unavailable_rather_than_safe() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(FixtureChain::new().down(1)),
            ..Setup::default()
        },
    )
    .await;
    let raw = eip1559(1, 21_000, RECIPIENT, 1);

    let (status, body) = common::call(
        &app,
        &Protected::post("/v1/simulate", &simulate_body(1, &raw)),
    )
    .await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "unavailable");
}

fn word(address: Address) -> B256 {
    address.into_word()
}

#[tokio::test]
async fn approvals_fold_the_owners_logs_and_leave_no_trace_of_the_owner() {
    let owner = address!("1111111111111111111111111111111111111111");
    let token = address!("2222222222222222222222222222222222222222");
    let spender = address!("3333333333333333333333333333333333333333");
    let log = |amount: u64, block: u64| ChainLog {
        address: token,
        topics: vec![
            keccak256(b"Approval(address,address,uint256)"),
            word(owner),
            word(spender),
        ],
        data: Bytes::from(B256::left_padding_from(&amount.to_be_bytes()).to_vec()),
        block_number: block,
        log_index: 0,
        tx_hash: B256::ZERO,
    };
    let chain = FixtureChain::new()
        .with_head(1, 100)
        .with_clock(1, common::now() - 100 * 12, 12)
        .with_logs(1, vec![log(5, 10), log(7, 20)]);
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            ..Setup::default()
        },
    )
    .await;
    let body =
        json!({"chain_id": "1", "owner": format!("{owner:#x}"), "from_block": "0"}).to_string();

    let (status, answer) = common::call_bound(
        &app,
        &Protected::post("/v1/approvals", &body),
        Binding::Chain {
            chain_id: 1,
            min_block: 100,
        },
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{answer}");
    assert_eq!(answer["to_block"], "100");
    let approvals = answer["approvals"].as_array().unwrap();
    assert_eq!(approvals.len(), 1, "{answer}");
    assert_eq!(approvals[0]["token"], token.to_checksum(None));
    assert_eq!(approvals[0]["spender"], spender.to_checksum(None));
    assert_eq!(approvals[0]["amount"], "7");
    assert_eq!(approvals[0]["block_number"], "20");
}

#[tokio::test]
async fn without_a_node_approvals_are_unavailable() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let body =
        r#"{"chain_id":"1","owner":"0x1111111111111111111111111111111111111111","from_block":"0"}"#;

    let (status, answer) = common::call(&app, &Protected::post("/v1/approvals", body)).await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(answer["error"]["code"], "unavailable");
}

#[tokio::test]
async fn flags_page_with_a_cursor_and_report_watcher_heads() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    for (index, address) in [[1_u8; 20], [2; 20], [3; 20]].iter().enumerate() {
        sqlx::query(
            "INSERT INTO flags (chain_id, address, kind, severity, block_number, tx_hash, log_index, published_at, facts)
             VALUES (1, $1, 'proxy_upgrade', 'caution', $2, $3, 0, now(),
                     '{\"previous_implementation\":null,\"new_implementation\":\"0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed\"}'::jsonb)",
        )
        .bind(address.as_slice())
        .bind(i64::try_from(index).unwrap())
        .bind([u8::try_from(index).unwrap(); 32].as_slice())
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO watcher_cursors (chain_id, block_number, block_hash) VALUES (1, 42, $1)",
    )
    .bind([9_u8; 32].as_slice())
    .execute(&pool)
    .await
    .unwrap();
    let app = common::app(&backend).await;

    let (status, all) = common::call(&app, &Protected::get("/v1/flags")).await;
    assert_eq!(status, StatusCode::OK);
    let flags = all["flags"].as_array().unwrap();
    assert_eq!(flags.len(), 3);
    assert_eq!(flags[0]["kind"], "proxy_upgrade");
    assert_eq!(flags[0]["severity"], "caution");
    assert_eq!(
        flags[0]["facts"],
        json!({
            "previous_implementation": null,
            "new_implementation": "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"
        })
    );
    assert_eq!(all["has_more"], false);
    assert_eq!(
        all["watcher_head"],
        json!([{"chain_id": "1", "block_number": "42"}])
    );
    // No probe has run in the test app, so every served chain is listed and none is live.
    let simulation = all["simulation"].as_array().unwrap();
    assert_eq!(simulation.len(), vigil_api::chain::SUPPORTED_CHAINS.len());
    assert!(simulation.iter().all(|entry| entry["ok"] == false));
    assert_eq!(simulation[1], json!({"chain_id": "84532", "ok": false}));

    let first = flags[0]["id"].as_str().unwrap();
    let (_, rest) = common::call(&app, &Protected::get(&format!("/v1/flags?since={first}"))).await;
    assert_eq!(rest["flags"].as_array().unwrap().len(), 2);
    assert_eq!(rest["next"], flags[2]["id"]);

    let (status, gone) = common::call(&app, &Protected::get("/v1/flags?since=999999")).await;
    assert_eq!(status, StatusCode::GONE);
    assert_eq!(gone["error"]["code"], "gone");
}

#[tokio::test]
async fn phishing_domains_need_a_recorded_fetch_and_page_by_cursor() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let app = common::app(&backend).await;

    let (status, _) = common::call(&app, &Protected::get("/v1/phishing-domains")).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);

    sqlx::query("INSERT INTO phishing_source (updated_at) VALUES (now())")
        .execute(&pool)
        .await
        .unwrap();
    for (list, domain, present) in [
        ("block", "evil.example", true),
        ("block", "worse.example", true),
        ("block", "evil.example", false),
        ("allow", "good.example", true),
    ] {
        sqlx::query("INSERT INTO phishing_domains (list, domain, present, changed_at) VALUES ($1, $2, $3, now())")
            .bind(list)
            .bind(domain)
            .bind(present)
            .execute(&pool)
            .await
            .unwrap();
    }

    let (status, full) = common::call(&app, &Protected::get("/v1/phishing-domains")).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(full["block_add"], json!(["worse.example"]));
    assert_eq!(full["allow_add"], json!(["good.example"]));
    assert_eq!(full["has_more"], false);

    let (_, delta) = common::call(&app, &Protected::get("/v1/phishing-domains?since=2")).await;
    assert_eq!(delta["block_remove"], json!(["evil.example"]));
    assert_eq!(delta["allow_add"], json!(["good.example"]));
    assert_eq!(delta["block_add"], json!([]));

    let (status, _) = common::call(&app, &Protected::get("/v1/phishing-domains?since=500")).await;
    assert_eq!(status, StatusCode::GONE);
}

#[tokio::test]
async fn push_tokens_register_and_remove_idempotently() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let app = common::app(&backend).await;
    let body = r#"{"provider":"expo","token":"ExponentPushToken[abcdef]"}"#;

    for _ in 0..2 {
        let (status, _) =
            common::send_protected(&app, &Protected::post_harder("/v1/push-tokens", body, 2)).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM push_tokens")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 1);

    for _ in 0..2 {
        let (status, _) =
            common::send_protected(&app, &Protected::post("/v1/push-tokens/remove", body)).await;
        assert_eq!(status, StatusCode::NO_CONTENT);
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM push_tokens")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(count, 0);

    let (status, error) = common::call(
        &app,
        &Protected::post_harder("/v1/push-tokens", r#"{"provider":"sms","token":"x"}"#, 2),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["code"], "validation_failed");
}

#[tokio::test]
async fn a_push_token_may_name_its_platform_and_keeps_it_when_registered_again_without() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let app = common::app(&backend).await;
    let platform = || async {
        sqlx::query_scalar::<_, Option<String>>("SELECT platform FROM push_tokens")
            .fetch_one(&pool)
            .await
            .unwrap()
    };

    let with = r#"{"provider":"expo","token":"ExponentPushToken[abcdef]","platform":"android"}"#;
    let (status, _) =
        common::send_protected(&app, &Protected::post_harder("/v1/push-tokens", with, 2)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(platform().await.as_deref(), Some("android"));

    let without = r#"{"provider":"expo","token":"ExponentPushToken[abcdef]"}"#;
    let (status, _) =
        common::send_protected(&app, &Protected::post_harder("/v1/push-tokens", without, 2)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(platform().await.as_deref(), Some("android"));

    let (status, error) = common::call(
        &app,
        &Protected::post_harder(
            "/v1/push-tokens",
            r#"{"provider":"expo","token":"ExponentPushToken[abcdef]","platform":"windows"}"#,
            2,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["details"][0]["field"], "platform");
}

#[tokio::test]
async fn nothing_the_user_sent_is_left_in_postgres_or_redis() {
    let owner = address!("7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a");
    let token = address!("2222222222222222222222222222222222222222");
    let spender = address!("3333333333333333333333333333333333333333");
    let chain = FixtureChain::new()
        .with_head(1, 100)
        .with_logs(
            1,
            vec![ChainLog {
                address: token,
                topics: vec![
                    keccak256(b"Approval(address,address,uint256)"),
                    word(owner),
                    word(spender),
                ],
                data: Bytes::from(vec![0_u8; 32]),
                block_number: 5,
                log_index: 0,
                tx_hash: B256::ZERO,
            }],
        )
        .with_state(1, common::at_present(ETH_TRANSFER));
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            ..Setup::default()
        },
    )
    .await;

    let approvals =
        json!({"chain_id": "1", "owner": format!("{owner:#x}"), "from_block": "0"}).to_string();
    common::send_protected(&app, &Protected::post("/v1/approvals", &approvals)).await;
    let raw = eip1559(1, 21_000, RECIPIENT, 1);
    let simulation = json!({
        "chain_id": "1",
        "from": format!("{owner:#x}"),
        "tx": URL_SAFE_NO_PAD.encode(&raw),
    })
    .to_string();
    common::send_protected(&app, &Protected::post("/v1/simulate", &simulation)).await;
    common::send_protected(&app, &Protected::get("/v1/flags")).await;

    let needle = "7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a7a";
    let pool = common::api_pool(&backend).await;
    let tables: Vec<String> =
        sqlx::query_scalar("SELECT tablename::text FROM pg_tables WHERE schemaname = 'public'")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert!(tables.len() >= 6, "{tables:?}");
    // The names come from the catalogue above, never from a request.
    for table in tables {
        let rows: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
            "SELECT t::text FROM {table} t"
        )))
        .fetch_all(&pool)
        .await
        .unwrap();
        for row in rows {
            let row = row.to_lowercase();
            assert!(!row.contains(needle), "{table} holds the owner");
            assert!(
                !row.contains(&format!("\\x{needle}")),
                "{table} holds the owner"
            );
        }
    }

    let client = redis::Client::open(
        redis::IntoConnectionInfo::into_connection_info(secrecy::ExposeSecret::expose_secret(
            &backend.redis_url,
        ))
        .unwrap(),
    )
    .unwrap();
    let mut connection = client.get_multiplexed_async_connection().await.unwrap();
    let keys: Vec<Vec<u8>> = redis::cmd("KEYS")
        .arg("*")
        .query_async(&mut connection)
        .await
        .unwrap();
    assert!(!keys.is_empty());
    for key in keys {
        let text = String::from_utf8_lossy(&key).to_lowercase();
        assert!(!text.contains(needle));
    }
}

struct StubPrices;

impl PriceSource for StubPrices {
    fn current(&self) -> BoxFuture<'_, Result<Vec<PriceEntry>, PriceError>> {
        Box::pin(async {
            Ok(vec![
                PriceEntry {
                    chain_id: 1,
                    token: None,
                    usd_e18: U256::from(3_000_u64) * U256::from(10_u64).pow(U256::from(18_u64)),
                    usd_24h_ago_e18: None,
                },
                PriceEntry {
                    chain_id: 1,
                    token: Some(address!("a0b86991c6218b36c1d19d4a2e9eb0ce3606eb48")),
                    usd_e18: U256::from(10_u64).pow(U256::from(18_u64)),
                    usd_24h_ago_e18: Some(U256::from(10_u64).pow(U256::from(18_u64))),
                },
            ])
        })
    }

    fn history(
        &self,
        _: u64,
        _: Option<Address>,
        _: Range,
    ) -> BoxFuture<'_, Result<Vec<HistoryPoint>, PriceError>> {
        Box::pin(async {
            Ok(vec![
                HistoryPoint {
                    at: common::now() - 100,
                    usd_e18: U256::from(1_u64),
                },
                HistoryPoint {
                    at: common::now() - 50,
                    usd_e18: U256::from(2_u64),
                },
            ])
        })
    }
}

#[tokio::test]
async fn prices_and_history_come_from_the_source_as_integers() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            prices: Some(Arc::new(StubPrices)),
            ..Setup::default()
        },
    )
    .await;

    let (status, body) = common::call(&app, &Protected::get("/v1/prices")).await;
    assert_eq!(status, StatusCode::OK);
    let prices = body["prices"].as_array().unwrap();
    assert_eq!(prices.len(), 2);
    assert_eq!(prices[0]["usd_e18"], "3000000000000000000000");
    assert_eq!(prices[0]["token"], Value::Null);
    assert_eq!(
        prices[1]["token"],
        "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"
    );

    let history = json!({"chain_id": "1", "token": null, "range": "day"}).to_string();
    let (status, body) = common::call(&app, &Protected::post("/v1/prices/history", &history)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["points"][1]["usd_e18"], "2");

    let off_list = json!({"chain_id": "1", "token": "0x00000000000000000000000000000000000000aa", "range": "day"})
        .to_string();
    let (status, body) =
        common::call(&app, &Protected::post("/v1/prices/history", &off_list)).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["points"], json!([]));
}

#[tokio::test]
async fn prices_are_unavailable_without_a_source() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;

    let (status, body) = common::call(&app, &Protected::get("/v1/prices")).await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "unavailable");
}

#[tokio::test]
async fn registering_a_push_token_costs_two_bits_more_than_a_lookup() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let body = r#"{"provider":"expo","token":"ExponentPushToken[abcdef]"}"#;
    // A proof for the base difficulty meets this route's only one time in four, so some attempt
    // in sixty-four is refused for its proof, and none can be refused for its body.
    let mut refused = false;
    for _ in 0..64 {
        let response = common::send(&app, Protected::post("/v1/push-tokens", body).build()).await;
        if response.status() == StatusCode::UNAUTHORIZED {
            let body = common::json_body(response).await;
            assert_eq!(body["error"]["code"], "pow_insufficient");
            refused = true;
            break;
        }
    }
    assert!(refused);
}

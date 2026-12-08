#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::sync::Arc;

use alloy_primitives::{Address, B256, Bytes, U256, address, keccak256};
use alloy_sol_types::{SolCall, sol};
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
            common::send_protected(&app, &Protected::post("/v1/push-tokens", body)).await;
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
        &Protected::post("/v1/push-tokens", r#"{"provider":"sms","token":"x"}"#),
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
    let (status, _) = common::send_protected(&app, &Protected::post("/v1/push-tokens", with)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(platform().await.as_deref(), Some("android"));

    let without = r#"{"provider":"expo","token":"ExponentPushToken[abcdef]"}"#;
    let (status, _) =
        common::send_protected(&app, &Protected::post("/v1/push-tokens", without)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(platform().await.as_deref(), Some("android"));

    let (status, error) = common::call(
        &app,
        &Protected::post(
            "/v1/push-tokens",
            r#"{"provider":"expo","token":"ExponentPushToken[abcdef]","platform":"windows"}"#,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["details"][0]["field"], "platform");
}

sol! {
    function avatar() external view returns (address);
    function target() external view returns (address);
    function queueNonce() external view returns (uint256);
    function txNonce() external view returns (uint256);
    function txCooldown() external view returns (uint256);
    function txExpiration() external view returns (uint256);
    function txCreatedAt(uint256 nonce) external view returns (uint256);
    event TransactionAdded(
        uint256 indexed queueNonce,
        bytes32 indexed txHash,
        address to,
        uint256 value,
        bytes data,
        uint8 operation
    );
}

const VAULT_SAFE: Address = address!("4444444444444444444444444444444444444444");
const VAULT_MODULE: Address = address!("5555555555555555555555555555555555555555");

fn address_word_of(value: Address) -> Bytes {
    Bytes::from(value.into_word().to_vec())
}

fn number_word(value: u64) -> Bytes {
    Bytes::from(U256::from(value).to_be_bytes::<32>().to_vec())
}

/// A chain on which the Safe has enabled the module and the module acts on that Safe only.
fn vault_chain(head: u64) -> FixtureChain {
    let mut enabled = vec![0x2d, 0x9a, 0xd5, 0x3d];
    enabled.extend_from_slice(&[0; 12]);
    enabled.extend_from_slice(VAULT_MODULE.as_slice());
    FixtureChain::new()
        .with_head(1, head)
        .with_call(1, VAULT_SAFE, Bytes::from(enabled), number_word(1))
        .with_call(
            1,
            VAULT_MODULE,
            avatarCall {}.abi_encode().into(),
            address_word_of(VAULT_SAFE),
        )
        .with_call(
            1,
            VAULT_MODULE,
            targetCall {}.abi_encode().into(),
            address_word_of(VAULT_SAFE),
        )
}

fn vault_body(module: Address) -> String {
    json!({"chain_id": "1", "safe": format!("{VAULT_SAFE:#x}"), "delay_module": format!("{module:#x}")}).to_string()
}

#[tokio::test]
async fn vault_watch_needs_an_enabled_module_and_expires() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(vault_chain(50)),
            ..Setup::default()
        },
    )
    .await;
    let mut request = Protected::post("/v1/vaults/watch", &vault_body(VAULT_MODULE));
    request.difficulty = common::TEST_DIFFICULTY + 2;

    let (status, _) = common::send_protected(&app, &request).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let secs: i64 = sqlx::query_scalar(
        "SELECT EXTRACT(EPOCH FROM (expires_at - now()))::bigint FROM vault_watch",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!((29 * 86_400..=30 * 86_400).contains(&secs), "{secs}");

    let other = address!("6666666666666666666666666666666666666666");
    let mut request = Protected::post("/v1/vaults/watch", &vault_body(other));
    request.difficulty = common::TEST_DIFFICULTY + 2;
    let (status, error) = common::call(&app, &request).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["code"], "validation_failed");
}

#[tokio::test]
async fn vault_watch_refuses_a_module_that_acts_on_another_account() {
    let stranger = address!("9999999999999999999999999999999999999999");
    let chain = vault_chain(50).with_call(
        1,
        VAULT_MODULE,
        targetCall {}.abi_encode().into(),
        address_word_of(stranger),
    );
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            ..Setup::default()
        },
    )
    .await;
    let mut request = Protected::post("/v1/vaults/watch", &vault_body(VAULT_MODULE));
    request.difficulty = common::TEST_DIFFICULTY + 2;

    let (status, error) = common::call(&app, &request).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["details"][0]["field"], "delay_module");
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM vault_watch")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn vault_watch_costs_two_bits_more_than_other_routes() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(vault_chain(50)),
            ..Setup::default()
        },
    )
    .await;
    // A proof for the base difficulty meets the vault route's only one time in four, so some
    // attempt in sixty-four is refused for its proof, and none can be refused for its body.
    let mut refused = false;
    for _ in 0..64 {
        let request = Protected::post("/v1/vaults/watch", &vault_body(VAULT_MODULE));
        let response = common::send(&app, request.build()).await;
        if response.status() == StatusCode::UNAUTHORIZED {
            let body = common::json_body(response).await;
            assert_eq!(body["error"]["code"], "pow_insufficient");
            refused = true;
            break;
        }
    }
    assert!(refused);
}

#[tokio::test]
async fn vault_watch_stops_at_the_cap_and_tells_when_to_come_back() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    sqlx::query(
        "INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
         SELECT 1, decode(lpad(to_hex(n), 40, '0'), 'hex'), decode(lpad(to_hex(n), 40, '0'), 'hex'),
                now() + interval '10 days'
         FROM generate_series(1000, 10999) AS n",
    )
    .execute(&pool)
    .await
    .unwrap();
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(vault_chain(50)),
            ..Setup::default()
        },
    )
    .await;
    let mut request = Protected::post("/v1/vaults/watch", &vault_body(VAULT_MODULE));
    request.difficulty = common::TEST_DIFFICULTY + 2;

    let response = common::send(&app, request.build()).await;

    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(response.headers().contains_key("retry-after"));
}

const QUEUE_GENESIS: u64 = 1_700_000_000;

fn queued_log(nonce: u8, block: u64, to: Address, data: &[u8]) -> ChainLog {
    use alloy_sol_types::SolEvent;
    let event = TransactionAdded {
        queueNonce: U256::from(nonce),
        txHash: B256::repeat_byte(nonce),
        to,
        value: U256::from(7),
        data: data.to_vec().into(),
        operation: 0,
    };
    let log = event.encode_log_data();
    ChainLog {
        address: VAULT_MODULE,
        topics: log.topics().to_vec(),
        data: log.data.clone(),
        block_number: block,
        tx_hash: B256::repeat_byte(0xd0 + nonce),
        log_index: u64::from(nonce),
    }
}

/// Three items queued in blocks 40, 41 and 42 at twelve seconds a block; two are still waiting.
fn queue_chain() -> FixtureChain {
    let sender = address!("00000000000000000000000000000000000000ee");
    let mut chain = vault_chain(60)
        .with_clock(1, QUEUE_GENESIS, 12)
        .with_call(
            1,
            VAULT_MODULE,
            queueNonceCall {}.abi_encode().into(),
            number_word(3),
        )
        .with_call(
            1,
            VAULT_MODULE,
            txNonceCall {}.abi_encode().into(),
            number_word(1),
        )
        .with_call(
            1,
            VAULT_MODULE,
            txCooldownCall {}.abi_encode().into(),
            number_word(86_400),
        )
        .with_call(
            1,
            VAULT_MODULE,
            txExpirationCall {}.abi_encode().into(),
            number_word(0),
        )
        .with_logs(
            1,
            vec![
                queued_log(0, 40, RECIPIENT, b""),
                queued_log(1, 41, RECIPIENT, &[0xde, 0xad]),
                queued_log(2, 42, SENDER, b""),
            ],
        );
    for nonce in 0..3_u8 {
        chain = chain.with_call(
            1,
            VAULT_MODULE,
            txCreatedAtCall {
                nonce: U256::from(nonce),
            }
            .abi_encode()
            .into(),
            number_word(QUEUE_GENESIS + (40 + u64::from(nonce)) * 12),
        );
        chain = chain.with_sender(1, B256::repeat_byte(0xd0 + nonce), sender);
    }
    chain
}

fn queue_body(from_nonce: &str) -> String {
    json!({
        "chain_id": "1",
        "safe": format!("{VAULT_SAFE:#x}"),
        "delay_module": format!("{VAULT_MODULE:#x}"),
        "from_nonce": from_nonce,
    })
    .to_string()
}

#[tokio::test]
async fn the_queue_lists_the_items_and_binds_the_answer_to_the_block() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(queue_chain()),
            ..Setup::default()
        },
    )
    .await;
    let request = Protected::post("/v1/vaults/queue", &queue_body("1"));

    let (status, answer) = common::call_bound(
        &app,
        &request,
        Binding::Chain {
            chain_id: 1,
            min_block: 60,
        },
    )
    .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["queue_nonce"], "3");
    assert_eq!(answer["tx_nonce"], "1");
    assert_eq!(answer["cooldown"], "86400");
    assert_eq!(answer["expiration"], "0");
    assert_eq!(answer["has_more"], false);
    assert_eq!(answer["to_nonce"], "3");
    let items = answer["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["nonce"], "1");
    assert_eq!(items[0]["to"], RECIPIENT.to_checksum(None));
    assert_eq!(items[0]["value"], "7");
    assert_eq!(items[0]["data"], URL_SAFE_NO_PAD.encode([0xde, 0xad]));
    assert_eq!(items[0]["block_number"], "41");
    assert_eq!(
        items[0]["tx_from"],
        address!("00000000000000000000000000000000000000ee").to_checksum(None)
    );
    assert_eq!(items[1]["nonce"], "2");
}

#[tokio::test]
async fn the_queue_is_empty_past_the_end_and_refuses_a_module_that_is_not_the_vaults() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(queue_chain()),
            ..Setup::default()
        },
    )
    .await;

    let (status, answer) = common::call_bound(
        &app,
        &Protected::post("/v1/vaults/queue", &queue_body("3")),
        Binding::Chain {
            chain_id: 1,
            min_block: 60,
        },
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["items"], json!([]));
    assert_eq!(answer["to_nonce"], "3");

    let other = json!({
        "chain_id": "1",
        "safe": "0x7777777777777777777777777777777777777777",
        "delay_module": format!("{VAULT_MODULE:#x}"),
        "from_nonce": "0",
    })
    .to_string();
    let (status, error) = common::call(&app, &Protected::post("/v1/vaults/queue", &other)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["details"][0]["field"], "delay_module");

    let (status, error) = common::call(
        &app,
        &Protected::post(
            "/v1/vaults/queue",
            r#"{"chain_id":"1","safe":"0x1","delay_module":"0x2","from_nonce":"-1"}"#,
        ),
    )
    .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["code"], "validation_failed");
}

#[tokio::test]
async fn the_queue_without_a_node_is_unavailable_rather_than_empty() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(FixtureChain::new().with_head(1, 60).down(1)),
            ..Setup::default()
        },
    )
    .await;

    let (status, error) =
        common::call(&app, &Protected::post("/v1/vaults/queue", &queue_body("0"))).await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(error["error"]["code"], "unavailable");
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

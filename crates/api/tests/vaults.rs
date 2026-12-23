#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::sync::Arc;
use std::sync::atomic::{AtomicU32, Ordering};

use alloy_primitives::{Address, B256, Bytes, U256, address};
use alloy_sol_types::{SolCall, sol};
use axum::http::StatusCode;
use base64::Engine;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use common::vault::{self, CANCELLER, CHAIN, DELAY, GUARDIAN, OWNER, SAFE};
use common::{Protected, Setup};
use serde_json::json;
use vigil_api::ScanSettings;
use vigil_api::chain::{
    BoxFuture, Chain, ChainError, ChainLog, FixtureChain, LogFilter, PinnedState,
};
use vigil_core::signed_response::Binding;

const RECIPIENT: Address = address!("0000000000000000000000000000000000000b0b");
const SENDER: Address = address!("00000000000000000000000000000000000a11ce");

sol! {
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

fn number_word(value: u64) -> Bytes {
    Bytes::from(U256::from(value).to_be_bytes::<32>().to_vec())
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
        address: DELAY,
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
    let mut chain = common::vault::chain(60)
        .with_clock(CHAIN, QUEUE_GENESIS, 12)
        .with_call(
            CHAIN,
            DELAY,
            queueNonceCall {}.abi_encode().into(),
            number_word(3),
        )
        .with_call(
            CHAIN,
            DELAY,
            txNonceCall {}.abi_encode().into(),
            number_word(1),
        )
        .with_call(
            CHAIN,
            DELAY,
            txCooldownCall {}.abi_encode().into(),
            number_word(86_400),
        )
        .with_call(
            CHAIN,
            DELAY,
            txExpirationCall {}.abi_encode().into(),
            number_word(0),
        )
        .with_logs(
            CHAIN,
            vec![
                queued_log(0, 40, RECIPIENT, b""),
                queued_log(1, 41, RECIPIENT, &[0xde, 0xad]),
                queued_log(2, 42, SENDER, b""),
            ],
        );
    for nonce in 0..3_u8 {
        chain = chain.with_call(
            CHAIN,
            DELAY,
            txCreatedAtCall {
                nonce: U256::from(nonce),
            }
            .abi_encode()
            .into(),
            number_word(QUEUE_GENESIS + (40 + u64::from(nonce)) * 12),
        );
        chain = chain.with_sender(CHAIN, B256::repeat_byte(0xd0 + nonce), sender);
    }
    chain
}

fn queue_body(from_nonce: &str) -> String {
    json!({
        "chain_id": CHAIN.to_string(),
        "safe": format!("{SAFE:#x}"),
        "delay_module": format!("{DELAY:#x}"),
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
            chain_id: CHAIN,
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
            chain_id: CHAIN,
            min_block: 60,
        },
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["items"], json!([]));
    assert_eq!(answer["to_nonce"], "3");

    let other = json!({
        "chain_id": CHAIN.to_string(),
        "safe": "0x7777777777777777777777777777777777777777",
        "delay_module": format!("{DELAY:#x}"),
        "from_nonce": "0",
    })
    .to_string();
    let (status, error) = common::call(&app, &Protected::post("/v1/vaults/queue", &other)).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["details"][0]["field"], "safe");

    let (status, error) = common::call(
        &app,
        &Protected::post(
            "/v1/vaults/queue",
            r#"{"chain_id":"84532","safe":"0x1","delay_module":"0x2","from_nonce":"-1"}"#,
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
            chain: Arc::new(FixtureChain::new().with_head(CHAIN, 60).down(CHAIN)),
            ..Setup::default()
        },
    )
    .await;

    let (status, error) =
        common::call(&app, &Protected::post("/v1/vaults/queue", &queue_body("0"))).await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(error["error"]["code"], "unavailable");
}

fn bound() -> Binding {
    Binding::Chain {
        chain_id: CHAIN,
        min_block: 60,
    }
}

fn watch_body(chain_id: u64) -> String {
    json!({
        "chain_id": chain_id.to_string(),
        "safe": format!("{SAFE:#x}"),
        "delay_module": format!("{DELAY:#x}"),
    })
    .to_string()
}

fn watch_request(chain_id: u64) -> Protected {
    let mut request = Protected::post("/v1/vaults/watch", &watch_body(chain_id));
    request.difficulty = common::TEST_DIFFICULTY + 2;
    request
}

#[tokio::test]
async fn a_vault_the_app_would_verify_is_watched_for_thirty_days() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(vault::chain(50)),
            ..Setup::default()
        },
    )
    .await;

    let (status, _) = common::send_protected(&app, &watch_request(CHAIN)).await;

    assert_eq!(status, StatusCode::NO_CONTENT);
    let secs: i64 = sqlx::query_scalar(
        "SELECT EXTRACT(EPOCH FROM (expires_at - now()))::bigint FROM vault_watch",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!((29 * 86_400..=30 * 86_400).contains(&secs), "{secs}");
}

#[tokio::test]
async fn contracts_that_only_answer_the_right_questions_are_not_watched() {
    let stranger = address!("9999999999999999999999999999999999999999");
    let mut altered_canceller = vault::Parts::default().canceller_code;
    altered_canceller[10] ^= 1;
    let mut other_delay = vault::delay_code();
    other_delay[12] ^= 1;
    let broken: Vec<(&str, &str, vault::Parts)> = vec![
        (
            "a Safe that is not the pinned proxy",
            "safe",
            vault::Parts {
                safe_code: vec![0x60, 0x00],
                ..vault::Parts::default()
            },
        ),
        (
            "a Safe over another singleton",
            "safe",
            vault::Parts {
                singleton: stranger,
                ..vault::Parts::default()
            },
        ),
        (
            "a module that is not the pinned Delay",
            "delay_module",
            vault::Parts {
                delay_code: other_delay,
                ..vault::Parts::default()
            },
        ),
        (
            "a Delay that acts on another account",
            "delay_module",
            vault::Parts {
                target: stranger,
                ..vault::Parts::default()
            },
        ),
        (
            "no canceller among the modules",
            "delay_module",
            vault::Parts {
                modules: vec![DELAY],
                ..vault::Parts::default()
            },
        ),
        (
            "a third module",
            "delay_module",
            vault::Parts {
                modules: vec![CANCELLER, DELAY, stranger],
                ..vault::Parts::default()
            },
        ),
        (
            "a canceller that differs from the template",
            "delay_module",
            vault::Parts {
                canceller_code: altered_canceller,
                ..vault::Parts::default()
            },
        ),
        (
            "a canceller whose guardian is not an owner",
            "delay_module",
            vault::Parts {
                owners: vec![OWNER, stranger],
                ..vault::Parts::default()
            },
        ),
        (
            "a Safe that needs only one of its two owners",
            "delay_module",
            vault::Parts {
                threshold: 1,
                ..vault::Parts::default()
            },
        ),
        (
            "a Safe with three owners",
            "delay_module",
            vault::Parts {
                owners: vec![OWNER, GUARDIAN, stranger],
                ..vault::Parts::default()
            },
        ),
    ];
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;

    for (name, field, parts) in broken {
        let app = common::app_with(
            &backend,
            Setup {
                chain: Arc::new(parts.chain_on(CHAIN, 50)),
                ..Setup::default()
            },
        )
        .await;
        let (status, error) = common::call(&app, &watch_request(CHAIN)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{name}");
        assert_eq!(error["error"]["details"][0]["field"], field, "{name}");
    }
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM vault_watch")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn a_chain_without_vault_support_is_refused() {
    let backend = common::start_migrated().await;
    let chain = vault::Parts::default().chain_on(1, 50);
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            ..Setup::default()
        },
    )
    .await;

    let (status, error) = common::call(&app, &watch_request(1)).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["details"][0]["field"], "chain_id");
}

#[tokio::test]
async fn vault_watch_costs_two_bits_more_than_other_routes() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(vault::chain(50)),
            ..Setup::default()
        },
    )
    .await;
    // A proof for the base difficulty meets the vault route's only one time in four, so some
    // attempt in sixty-four is refused for its proof, and none can be refused for its body.
    let mut refused = false;
    for _ in 0..64 {
        let request = Protected::post("/v1/vaults/watch", &watch_body(CHAIN));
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
async fn a_full_testnet_turns_a_new_vault_away_and_leaves_the_mainnet_alone() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let testnet_cap = i64::try_from(vigil_api::store::VAULT_WATCH_LIMIT_TESTNET).unwrap();
    sqlx::query(
        "INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
         SELECT $1, decode(lpad(to_hex(n), 40, '0'), 'hex'), decode(lpad(to_hex(n), 40, '0'), 'hex'),
                now() + interval '10 days'
         FROM generate_series(1000, 1000 + $2 - 1) AS n",
    )
    .bind(i64::try_from(CHAIN).unwrap())
    .bind(testnet_cap)
    .execute(&pool)
    .await
    .unwrap();
    let mainnet = vigil_core::vault::BASE;
    let chain = vault::Parts::default().chain_on(CHAIN, 50);
    let on_mainnet = vault::Parts::default().chain_on(mainnet, 50);
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            ..Setup::default()
        },
    )
    .await;
    let (status, _) = common::send_protected(&app, &watch_request(CHAIN)).await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    let held: i64 = sqlx::query_scalar("SELECT count(*) FROM vault_watch WHERE chain_id = $1")
        .bind(i64::try_from(CHAIN).unwrap())
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(held, testnet_cap);

    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(on_mainnet),
            ..Setup::default()
        },
    )
    .await;
    let (status, _) = common::send_protected(&app, &watch_request(mainnet)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let on_testnet: i64 =
        sqlx::query_scalar("SELECT count(*) FROM vault_watch WHERE chain_id = $1")
            .bind(i64::try_from(CHAIN).unwrap())
            .fetch_one(&pool)
            .await
            .unwrap();
    assert_eq!(on_testnet, testnet_cap);
}

#[tokio::test]
async fn extending_a_watch_still_works_when_the_chain_is_full() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(vault::chain(50)),
            ..Setup::default()
        },
    )
    .await;
    let (status, _) = common::send_protected(&app, &watch_request(CHAIN)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let testnet_cap = i64::try_from(vigil_api::store::VAULT_WATCH_LIMIT_TESTNET).unwrap();
    sqlx::query(
        "INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
         SELECT $1, decode(lpad(to_hex(n), 40, '0'), 'hex'), decode(lpad(to_hex(n), 40, '0'), 'hex'),
                now() + interval '10 days'
         FROM generate_series(1000, 1000 + $2) AS n",
    )
    .bind(i64::try_from(CHAIN).unwrap())
    .bind(testnet_cap)
    .execute(&pool)
    .await
    .unwrap();

    let (status, _) = common::send_protected(&app, &watch_request(CHAIN)).await;

    assert_eq!(status, StatusCode::NO_CONTENT);
}

/// Counts the log requests that reach the node and leaves every other read to the fixture.
struct CountingChain {
    inner: FixtureChain,
    log_requests: Arc<AtomicU32>,
}

impl Chain for CountingChain {
    fn head(&self, chain_id: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        self.inner.head(chain_id)
    }

    fn logs(
        &self,
        chain_id: u64,
        filter: LogFilter,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, ChainError>> {
        self.log_requests.fetch_add(1, Ordering::SeqCst);
        self.inner.logs(chain_id, filter)
    }

    fn call(
        &self,
        chain_id: u64,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        self.inner.call(chain_id, to, data, block)
    }

    fn code(
        &self,
        chain_id: u64,
        address: Address,
        block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        self.inner.code(chain_id, address, block)
    }

    fn storage(
        &self,
        chain_id: u64,
        address: Address,
        slot: B256,
        block: u64,
    ) -> BoxFuture<'_, Result<B256, ChainError>> {
        self.inner.storage(chain_id, address, slot, block)
    }

    fn block_time(&self, chain_id: u64, block: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        self.inner.block_time(chain_id, block)
    }

    fn transaction_sender(
        &self,
        chain_id: u64,
        hash: B256,
    ) -> BoxFuture<'_, Result<Option<Address>, ChainError>> {
        self.inner.transaction_sender(chain_id, hash)
    }

    fn pin(&self, chain_id: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        self.inner.pin(chain_id)
    }
}

#[tokio::test]
async fn one_queue_read_makes_at_most_sixteen_log_requests() {
    let log_requests = Arc::new(AtomicU32::new(0));
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(CountingChain {
                // Two more items counted than the logs hold, so the scan never finds them all
                // and keeps reading until its budget runs out.
                inner: queue_chain().with_call(
                    CHAIN,
                    DELAY,
                    queueNonceCall {}.abi_encode().into(),
                    number_word(5),
                ),
                log_requests: Arc::clone(&log_requests),
            }),
            // One block per request, so the range from block 39 to the head would take 22.
            scan: ScanSettings {
                chunk_blocks: 1,
                ..ScanSettings::default()
            },
            ..Setup::default()
        },
    )
    .await;

    let (status, answer) = common::call_bound(
        &app,
        &Protected::post("/v1/vaults/queue", &queue_body("0")),
        bound(),
    )
    .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(answer["has_more"], true);
    assert_eq!(log_requests.load(Ordering::SeqCst), 16);
}

#[tokio::test]
async fn a_fake_delay_gets_no_log_scan() {
    let log_requests = Arc::new(AtomicU32::new(0));
    // Answers every counter, so only the code checks can stop it.
    let fake = vault::Parts {
        delay_code: vec![0x60, 0x00],
        ..vault::Parts::default()
    };
    let mut inner = fake.chain_on(CHAIN, 60);
    for (call, value) in [
        (queueNonceCall {}.abi_encode(), 9_000_000),
        (txNonceCall {}.abi_encode(), 0),
        (txCooldownCall {}.abi_encode(), 1),
        (txExpirationCall {}.abi_encode(), 0),
    ] {
        inner = inner.with_call(CHAIN, DELAY, call.into(), number_word(value));
    }
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(CountingChain {
                inner,
                log_requests: Arc::clone(&log_requests),
            }),
            ..Setup::default()
        },
    )
    .await;

    let (status, error) =
        common::call(&app, &Protected::post("/v1/vaults/queue", &queue_body("0"))).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(error["error"]["details"][0]["field"], "delay_module");
    assert_eq!(log_requests.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn a_network_that_keeps_asking_for_scans_runs_out_of_log_requests() {
    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(queue_chain()),
            ..Setup::default()
        },
    )
    .await;

    // Each scan is charged for the calls it makes, never less than the sixteen log requests it
    // may issue, against six hundred and forty a minute.
    let mut answered = 0;
    while answered < 40 {
        let (status, _) = common::call_bound(
            &app,
            &Protected::post("/v1/vaults/queue", &queue_body("0")),
            bound(),
        )
        .await;
        if status != StatusCode::OK {
            break;
        }
        answered += 1;
    }
    assert!(answered < 40, "{answered} scans were answered");
    let response = common::send(
        &app,
        Protected::post("/v1/vaults/queue", &queue_body("0")).build(),
    )
    .await;

    assert_eq!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    assert!(response.headers().contains_key("retry-after"));
}

async fn watch_pad(parts: Option<vault::Parts>) -> (StatusCode, i64) {
    let pad = &vigil_core::vault::pad_vaults(CHAIN)[0];
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let chain = parts.map_or_else(
        || FixtureChain::new().with_head(CHAIN, 50),
        |parts| parts.chain_on(CHAIN, 50),
    );
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(chain),
            ..Setup::default()
        },
    )
    .await;
    let body = json!({
        "chain_id": CHAIN.to_string(),
        "safe": format!("{:#x}", pad.safe),
        "delay_module": format!("{:#x}", pad.delay),
    })
    .to_string();
    let mut request = Protected::post("/v1/vaults/watch", &body);
    request.difficulty = common::TEST_DIFFICULTY + 2;
    let (status, _) = common::send_protected(&app, &request).await;
    let rows = sqlx::query_scalar("SELECT count(*) FROM vault_watch")
        .fetch_one(&pool)
        .await
        .unwrap();
    (status, rows)
}

#[tokio::test]
async fn a_pad_vault_that_was_handed_over_is_watched_like_a_real_vault() {
    let pad = &vigil_core::vault::pad_vaults(CHAIN)[0];

    let (status, rows) = watch_pad(Some(vault::Parts::pad(pad))).await;

    assert_eq!(status, StatusCode::NO_CONTENT);
    assert_eq!(rows, 1);
}

#[tokio::test]
async fn a_pad_vault_that_is_not_deployed_is_refused() {
    let (status, rows) = watch_pad(None).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn a_pad_vault_still_owned_by_its_deployer_is_refused() {
    let pad = &vigil_core::vault::pad_vaults(CHAIN)[0];
    let mut parts = vault::Parts::pad(pad);
    parts.owners = vec![vigil_core::vault::PAD_DEPLOYER];

    let (status, rows) = watch_pad(Some(parts)).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn a_pad_vault_without_its_delay_enabled_is_refused() {
    let pad = &vigil_core::vault::pad_vaults(CHAIN)[0];
    let mut parts = vault::Parts::pad(pad);
    parts.modules = Vec::new();

    let (status, rows) = watch_pad(Some(parts)).await;

    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn a_pad_vault_with_a_second_owner_or_a_higher_threshold_is_refused() {
    let pad = &vigil_core::vault::pad_vaults(CHAIN)[0];
    let mut extra = vault::Parts::pad(pad);
    extra.owners.push(vault::OWNER);
    let mut two = vault::Parts::pad(pad);
    two.threshold = 2;

    assert_eq!(
        watch_pad(Some(extra)).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    assert_eq!(
        watch_pad(Some(two)).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
}

#[tokio::test]
async fn a_vault_already_in_the_set_is_answered_without_reading_the_chain() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(vault::chain(50)),
            ..Setup::default()
        },
    )
    .await;
    let (status, _) = common::send_protected(&app, &watch_request(CHAIN)).await;
    assert_eq!(status, StatusCode::NO_CONTENT);

    // The same vault again, against a node that cannot answer anything: it is already known, so
    // the answer is the same and the time does not depend on whether the node responds.
    let silent = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(FixtureChain::new()),
            ..Setup::default()
        },
    )
    .await;
    let (status, _) = common::send_protected(&silent, &watch_request(CHAIN)).await;

    assert_eq!(status, StatusCode::NO_CONTENT);
    let secs: i64 = sqlx::query_scalar(
        "SELECT EXTRACT(EPOCH FROM (expires_at - now()))::bigint FROM vault_watch",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    assert!(secs > 29 * 86_400, "{secs}");
}

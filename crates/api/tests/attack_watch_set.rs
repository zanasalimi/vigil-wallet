#![allow(
    clippy::unwrap_used,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

//! The watch set is shared by every user of a chain and is how a queued withdrawal reaches the
//! guardian. Each entry needs a vault that passes the server's checks, but such a vault is a few
//! cents of gas on Base, so anyone can register thousands. If a full set gave up its oldest
//! entry to each newcomer, a thief with a stolen owner key could push the victim's vault out,
//! queue the withdrawal and never be seen. A registered vault therefore stays until its entry
//! lapses, and a full set turns newcomers away where the app can show it.

mod common;

use std::sync::Arc;

use axum::http::StatusCode;
use common::vault::{self, CHAIN, DELAY, SAFE};
use common::{Protected, Setup};
use serde_json::json;
use sqlx::PgPool;

const VICTIM: i64 = 999;

/// Fills the chain to its cap with live entries. The victim's is the one renewed longest ago,
/// which is the one an eviction by age would take first.
async fn fill_with_victim_oldest(pool: &PgPool) {
    let cap = i64::try_from(vigil_api::store::VAULT_WATCH_LIMIT_TESTNET).unwrap();
    sqlx::query(
        "INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
         SELECT $1, decode(lpad(to_hex(n), 40, '0'), 'hex'), decode(lpad(to_hex(n), 40, '0'), 'hex'),
                now() + interval '10 days' + (n - $3) * interval '1 minute'
         FROM generate_series($3, $3 + $2 - 1) AS n",
    )
    .bind(i64::try_from(CHAIN).unwrap())
    .bind(cap)
    .bind(VICTIM)
    .execute(pool)
    .await
    .unwrap();
}

fn watch_body() -> String {
    json!({
        "chain_id": CHAIN.to_string(),
        "safe": format!("{SAFE:#x}"),
        "delay_module": format!("{DELAY:#x}"),
    })
    .to_string()
}

async fn register(backend: &common::Backend) -> StatusCode {
    let app = common::app_with(
        backend,
        Setup {
            chain: Arc::new(vault::chain(50)),
            ..Setup::default()
        },
    )
    .await;
    let mut request = Protected::post("/v1/vaults/watch", &watch_body());
    request.difficulty = common::TEST_DIFFICULTY + 2;
    common::send_protected(&app, &request).await.0
}

#[tokio::test]
async fn a_new_vault_never_pushes_a_registered_one_out_of_a_full_set() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    fill_with_victim_oldest(&pool).await;

    let status = register(&backend).await;

    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    let victim: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM vault_watch WHERE safe = decode(lpad(to_hex($1::bigint), 40, '0'), 'hex')",
    )
    .bind(VICTIM)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(victim, 1, "the vault renewed longest ago was evicted");
    let held: i64 = sqlx::query_scalar("SELECT count(*) FROM vault_watch")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(
        held,
        i64::try_from(vigil_api::store::VAULT_WATCH_LIMIT_TESTNET).unwrap()
    );
}

#[tokio::test]
async fn a_lapsed_vault_can_be_registered_again_while_the_set_is_full() {
    // An owner who did not unlock for a month finds the set full of someone else's entries.
    // Their own lapsed entry is still known, so renewing it needs no free room.
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    fill_with_victim_oldest(&pool).await;
    sqlx::query(
        "INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
         VALUES ($1, $2, $3, now() - interval '5 days')",
    )
    .bind(i64::try_from(CHAIN).unwrap())
    .bind(SAFE.as_slice())
    .bind(DELAY.as_slice())
    .execute(&pool)
    .await
    .unwrap();

    let status = register(&backend).await;

    assert_eq!(status, StatusCode::NO_CONTENT);
    let live: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM vault_watch WHERE safe = $1 AND expires_at > now()",
    )
    .bind(SAFE.as_slice())
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(live, 1);
}

#![allow(
    clippy::unwrap_used,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

//! The watch set is shared by every user of a chain and refuses new vaults once it holds its
//! cap. Each entry needs a vault that passes the server's checks, but such a vault is a few
//! cents of gas on Base, and once registered an entry is kept alive with nothing but a proof
//! of work every 30 days. Whoever fills the set therefore decides, for as long as they keep
//! renewing, that no new vault on the chain gets alerts.

mod common;

use std::sync::Arc;

use axum::http::StatusCode;
use common::vault::{self, CHAIN, DELAY, SAFE};
use common::{Protected, Setup};
use serde_json::json;

#[tokio::test]
async fn a_set_filled_by_one_party_still_takes_a_new_users_vault() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    // Entries an attacker registered for vaults of their own, each one live and renewed.
    let cap = i64::try_from(vigil_api::store::VAULT_WATCH_LIMIT_TESTNET).unwrap();
    sqlx::query(
        "INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
         SELECT $1, decode(lpad(to_hex(n), 40, '0'), 'hex'), decode(lpad(to_hex(n), 40, '0'), 'hex'),
                now() + interval '29 days'
         FROM generate_series(1000, 1000 + $2 - 1) AS n",
    )
    .bind(i64::try_from(CHAIN).unwrap())
    .bind(cap)
    .execute(&pool)
    .await
    .unwrap();
    let app = common::app_with(
        &backend,
        Setup {
            chain: Arc::new(vault::chain(50)),
            ..Setup::default()
        },
    )
    .await;
    let body = json!({
        "chain_id": CHAIN.to_string(),
        "safe": format!("{SAFE:#x}"),
        "delay_module": format!("{DELAY:#x}"),
    })
    .to_string();
    let mut request = Protected::post("/v1/vaults/watch", &body);
    request.difficulty = common::TEST_DIFFICULTY + 2;

    let (status, _) = common::send_protected(&app, &request).await;

    assert_eq!(
        status,
        StatusCode::NO_CONTENT,
        "a new user's vault was refused because others filled the set"
    );
}

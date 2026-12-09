#![allow(
    clippy::unwrap_used,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

//! A watched entry is only worth its place while the vault behind it still protects anyone.
//! The sweep re-reads a sample of entries and drops those whose Safe has stopped using the
//! Delay or no longer needs both owners, so a registration cannot hold a place for good after
//! its vault was taken apart. It never drops on a node error.

mod common;

use alloy_primitives::{Address, address};
use common::vault::{self, CANCELLER, CHAIN, DELAY, SAFE};
use sqlx::PgPool;
use vigil_api::chain::NoChain;
use vigil_api::store::Store;
use vigil_api::vault_sweep::sweep_watch_set;

async fn insert(pool: &PgPool, safe: Address, delay: Address) {
    sqlx::query(
        "INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at)
         VALUES ($1, $2, $3, now() + interval '10 days')",
    )
    .bind(i64::try_from(CHAIN).unwrap())
    .bind(safe.as_slice())
    .bind(delay.as_slice())
    .execute(pool)
    .await
    .unwrap();
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

async fn rows(pool: &PgPool) -> i64 {
    sqlx::query_scalar("SELECT count(*) FROM vault_watch")
        .fetch_one(pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn a_vault_that_still_checks_out_keeps_its_place() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    insert(&pool, SAFE, DELAY).await;

    let removed = sweep_watch_set(&Store::new(pool.clone()), &vault::chain(50), now(), 100)
        .await
        .unwrap();

    assert_eq!(removed, 0);
    assert_eq!(rows(&pool).await, 1);
}

#[tokio::test]
async fn a_safe_that_dropped_the_delay_or_the_second_owner_loses_its_place() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    for parts in [
        vault::Parts {
            modules: vec![CANCELLER],
            ..vault::Parts::default()
        },
        vault::Parts {
            threshold: 1,
            ..vault::Parts::default()
        },
        vault::Parts {
            owners: vec![address!("9999999999999999999999999999999999999999")],
            ..vault::Parts::default()
        },
    ] {
        insert(&pool, SAFE, DELAY).await;
        let removed = sweep_watch_set(
            &Store::new(pool.clone()),
            &parts.chain_on(CHAIN, 50),
            now(),
            100,
        )
        .await
        .unwrap();
        assert_eq!(removed, 1);
        assert_eq!(rows(&pool).await, 0);
    }
}

#[tokio::test]
async fn a_node_that_is_down_removes_nothing() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    insert(&pool, SAFE, DELAY).await;

    let outcome = sweep_watch_set(&Store::new(pool.clone()), &NoChain, now(), 100).await;

    assert_eq!(outcome.unwrap(), 0);
    assert_eq!(rows(&pool).await, 1);
}

#[tokio::test]
async fn a_pad_vault_in_its_final_state_is_kept() {
    let pad = &vigil_core::vault::pad_vaults(CHAIN)[0];
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    insert(&pool, pad.safe, pad.delay).await;

    let removed = sweep_watch_set(
        &Store::new(pool.clone()),
        &vault::Parts::pad(pad).chain_on(CHAIN, 50),
        now(),
        100,
    )
    .await
    .unwrap();

    assert_eq!(removed, 0);
    assert_eq!(rows(&pool).await, 1);
}

#[tokio::test]
async fn a_pad_vault_that_is_not_in_its_final_state_is_dropped() {
    let pad = &vigil_core::vault::pad_vaults(CHAIN)[0];
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    insert(&pool, pad.safe, pad.delay).await;
    let mut parts = vault::Parts::pad(pad);
    parts.owners = vec![vigil_core::vault::PAD_DEPLOYER];

    let removed = sweep_watch_set(
        &Store::new(pool.clone()),
        &parts.chain_on(CHAIN, 50),
        now(),
        100,
    )
    .await
    .unwrap();

    assert_eq!(removed, 1);
    assert_eq!(rows(&pool).await, 0);
}

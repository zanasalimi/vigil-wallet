#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use alloy_primitives::{B256, U256, address};
use vigil_api::phishing_import::Lists;
use vigil_api::store::{self, ImportSummary, Store};
use vigil_watcher::Watcher;
use vigil_watcher::config::{BurstSettings, ChainConfig, WatcherConfig};
use vigil_watcher::error::WakeError;
use vigil_watcher::facts::{
    BurstFacts, ConfigFacts, FlagFacts, HackedListFacts, NoExpiryFacts, OwnerFacts, QueuedFacts,
    UpgradeFacts, VaultChange,
};
use vigil_watcher::fixture::FixtureSource;
use vigil_watcher::store::FlagStore;
use vigil_watcher::types::{Cursor, FlagKind, NewFlag, Severity};
use vigil_watcher::wake::WakeSink;

fn flag(kind: FlagKind, block_number: u64, tx: u8) -> NewFlag {
    let module = address!("00000000000000000000000000000000000000bb");
    let facts = match kind {
        FlagKind::HackedList => FlagFacts::HackedList(HackedListFacts {
            reference: "entry-1".to_owned(),
        }),
        FlagKind::TransferBurst => FlagFacts::TransferBurst(BurstFacts {
            victims: 20,
            window_seconds: 600,
            recipients: 1,
        }),
        FlagKind::ProxyUpgrade => FlagFacts::ProxyUpgrade(UpgradeFacts {
            previous_implementation: None,
            new_implementation: Some(module),
        }),
        FlagKind::OwnershipChange => FlagFacts::OwnershipChange(OwnerFacts {
            previous_owner: module,
            new_owner: address!("00000000000000000000000000000000000000cc"),
        }),
        FlagKind::VaultTxQueued => FlagFacts::VaultTxQueued(QueuedFacts {
            delay_module: module,
            queue_nonce: U256::from(u64::from(tx)),
            queued_at: 1_700_000_000,
            tx_hash: B256::repeat_byte(tx),
            to: module,
            value: U256::ZERO,
            operation: 0,
        }),
        FlagKind::VaultConfigChange => FlagFacts::VaultConfigChange(ConfigFacts {
            delay_module: module,
            change: VaultChange::DelayCooldownSet,
            value: Some("86400".to_owned()),
        }),
        FlagKind::VaultNoExpiry => FlagFacts::VaultNoExpiry(NoExpiryFacts {
            delay_module: module,
        }),
    };
    NewFlag::new(
        1,
        address!("00000000000000000000000000000000000000aa"),
        block_number,
        Some(B256::repeat_byte(tx)),
        Some(0),
        facts,
    )
}

#[tokio::test]
async fn flags_keep_ids_dedup_and_severity() {
    let backend = common::start_migrated().await;
    let store = Store::new(common::api_pool(&backend).await);
    let now = common::now();

    let first = store
        .append_flags(
            vec![
                flag(FlagKind::ProxyUpgrade, 5, 1),
                flag(FlagKind::VaultTxQueued, 6, 2),
            ],
            now,
        )
        .await
        .unwrap();
    assert_eq!(first.len(), 2);
    assert!(first[0].id < first[1].id);
    assert_eq!(first[0].severity, Severity::Caution);
    assert_eq!(first[1].severity, Severity::Red);

    let again = store
        .append_flags(
            vec![
                flag(FlagKind::ProxyUpgrade, 5, 1),
                flag(FlagKind::OwnershipChange, 7, 3),
            ],
            now,
        )
        .await
        .unwrap();
    assert_eq!(
        again.len(),
        1,
        "a flag already stored is not appended twice"
    );

    let after = store.flags_since(first[0].id, 10).await.unwrap();
    assert_eq!(after.len(), 2);
    assert_eq!(after[0].flag.kind, FlagKind::VaultTxQueued);
    assert_eq!(after[0].published_at, now);
}

#[tokio::test]
async fn a_flag_without_a_transaction_is_unique_per_address_and_kind() {
    let backend = common::start_migrated().await;
    let store = Store::new(common::api_pool(&backend).await);
    let listed = NewFlag {
        tx_hash: None,
        log_index: None,
        ..flag(FlagKind::HackedList, 0, 0)
    };

    let first = store
        .append_flags(vec![listed.clone()], common::now())
        .await
        .unwrap();
    let second = store
        .append_flags(vec![listed], common::now())
        .await
        .unwrap();

    assert_eq!(first.len(), 1);
    assert!(second.is_empty());
}

#[tokio::test]
async fn cursors_are_saved_and_overwritten() {
    let backend = common::start_migrated().await;
    let store = Store::new(common::api_pool(&backend).await);
    assert_eq!(store.cursor(1).await.unwrap(), None);

    let first = Cursor {
        block_number: 10,
        block_hash: B256::repeat_byte(1),
    };
    let second = Cursor {
        block_number: 11,
        block_hash: B256::repeat_byte(2),
    };
    store.save_cursor(1, first).await.unwrap();
    store.save_cursor(1, second).await.unwrap();

    assert_eq!(store.cursor(1).await.unwrap(), Some(second));
    assert_eq!(store.cursor(2).await.unwrap(), None);
}

#[tokio::test]
async fn pruning_removes_what_outlived_its_retention() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let store = Store::new(pool.clone());
    let now = common::now();
    store
        .append_flags(
            vec![flag(FlagKind::ProxyUpgrade, 5, 1)],
            now - store::RETENTION_SECS - 10,
        )
        .await
        .unwrap();
    store
        .append_flags(vec![flag(FlagKind::ProxyUpgrade, 6, 2)], now)
        .await
        .unwrap();
    sqlx::query("INSERT INTO vault_watch (chain_id, safe, delay_module, expires_at) VALUES (1, $1, $2, now() - interval '61 days')")
        .bind([1_u8; 20].as_slice())
        .bind([2_u8; 20].as_slice())
        .execute(&pool)
        .await
        .unwrap();

    store::prune(&store, now).await.unwrap();

    let flags = store.flags_since(0, 10).await.unwrap();
    assert_eq!(flags.len(), 1);
    assert_eq!(flags[0].flag.block_number, 6);
    assert!(store.active_vaults(1, now).await.unwrap().is_empty());
    let rows: i64 = sqlx::query_scalar("SELECT count(*) FROM vault_watch")
        .fetch_one(&pool)
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

fn lists(block: &[&str], allow: &[&str], updated_at: u64) -> Lists {
    let own = |domains: &[&str]| domains.iter().map(|d| (*d).to_owned()).collect();
    Lists {
        updated_at,
        block: own(block),
        allow: own(allow),
    }
}

#[tokio::test]
async fn an_import_makes_the_stored_lists_equal_to_the_file() {
    let backend = common::start_migrated().await;
    let store = Store::new(common::api_pool(&backend).await);
    let now = common::now();
    let reviewed = now - 3_600;

    let first = store
        .import_phishing(
            &lists(&["a.example", "b.example"], &["ok.example"], reviewed),
            now,
        )
        .await
        .unwrap();
    assert_eq!(
        first,
        ImportSummary {
            added: 3,
            removed: 0
        }
    );
    let page = store
        .phishing_changes(None, now, 100)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(page.block_add, ["a.example", "b.example"]);
    assert_eq!(page.allow_add, ["ok.example"]);
    assert_eq!(page.source_updated_at, reviewed);
    let cursor = page.next;

    // The same file again writes nothing a client would have to download.
    let again = store
        .import_phishing(
            &lists(&["a.example", "b.example"], &["ok.example"], reviewed),
            now,
        )
        .await
        .unwrap();
    assert_eq!(again, ImportSummary::default());
    let quiet = store
        .phishing_changes(Some(cursor), now, 100)
        .await
        .unwrap()
        .unwrap();
    assert!(quiet.block_add.is_empty() && quiet.block_remove.is_empty());

    // A domain dropped from the file leaves, one added enters, and the timestamp moves.
    let later = reviewed + 600;
    let changed = store
        .import_phishing(&lists(&["b.example", "c.example"], &[], later), now)
        .await
        .unwrap();
    assert_eq!(
        changed,
        ImportSummary {
            added: 1,
            removed: 2
        }
    );
    let delta = store
        .phishing_changes(Some(cursor), now, 100)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(delta.block_add, ["c.example"]);
    assert_eq!(delta.block_remove, ["a.example"]);
    assert_eq!(delta.allow_remove, ["ok.example"]);
    assert_eq!(delta.source_updated_at, later);
    let current = store
        .phishing_changes(None, now, 100)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(current.block_add, ["b.example", "c.example"]);
    assert!(current.allow_add.is_empty());

    // A removed domain can come back.
    let back = store
        .import_phishing(
            &lists(&["a.example", "b.example", "c.example"], &[], later),
            now,
        )
        .await
        .unwrap();
    assert_eq!(
        back,
        ImportSummary {
            added: 1,
            removed: 0
        }
    );
}

struct NoWake;

impl WakeSink for NoWake {
    async fn wake(&self) -> Result<(), WakeError> {
        Ok(())
    }
}

#[tokio::test]
async fn the_watcher_keeps_its_flags_and_cursor_in_postgres() {
    let backend = common::start_migrated().await;
    let store = Store::new(common::api_pool(&backend).await);
    let config = WatcherConfig {
        chains: vec![ChainConfig {
            chain_id: 1,
            confirmations: 12,
            block_time_secs: 12,
            max_log_range: 100,
            max_blocks_per_tick: 10_000,
            start_block: Some(900),
            rpc_url: None,
            fallback_rpc_url: None,
        }],
        burst: BurstSettings {
            min_distinct_holders: 5,
            window_secs: 600,
            max_recipients: 3,
            min_holder_age_secs: 1_200,
            max_tracked_pairs: 1000,
        },
        wake_interval_secs: 10,
        poll_interval_secs: 4,
        hacked_list_path: None,
    };
    let fixture = include_bytes!("../../watcher/tests/fixtures/global.json");
    let source = FixtureSource::from_json(fixture).unwrap();

    let mut watcher = Watcher::new(&config, source, store.clone(), NoWake).unwrap();
    let report = watcher.tick(1, common::now()).await.unwrap();
    assert_eq!(report.new_flags, 4);
    let stored = store.flags_since(0, 100).await.unwrap();
    assert_eq!(stored.len(), 4);
    assert!(stored.windows(2).all(|pair| pair[0].id < pair[1].id));

    // A new watcher on the same database resumes after the saved cursor and adds nothing.
    let source = FixtureSource::from_json(fixture).unwrap();
    let mut resumed = Watcher::new(&config, source, store.clone(), NoWake).unwrap();
    assert_eq!(resumed.tick(1, common::now()).await.unwrap().new_flags, 0);
    assert_eq!(store.flags_since(0, 100).await.unwrap().len(), 4);
}

//! End-to-end scans over recorded log fixtures. No network, no wall clock.
#![allow(
    clippy::unwrap_used,
    reason = "helpers in an integration test; a failure should abort the test"
)]

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use alloy_primitives::{Address, B256, Bytes, U256, address};
use alloy_sol_types::{SolEvent, SolValue};
use vigil_watcher::Watcher;
use vigil_watcher::config::{BurstSettings, ChainConfig, WatcherConfig};
use vigil_watcher::error::{SourceError, WakeError};
use vigil_watcher::events::{
    DisabledModule, ExecutionFromModuleSuccess, TransactionAdded, TxCooldownSet, TxExpirationSet,
    Upgraded, expiration_call_data, tx_nonce_call_data,
};
use vigil_watcher::facts::{BurstFacts, FlagFacts, UpgradeFacts, VaultChange};
use vigil_watcher::fixture::{FixtureCall, FixtureChain, FixtureSource, derived_block_hash};
use vigil_watcher::source::{ChainSource, FallbackSource, LogQuery, TxInfo};
use vigil_watcher::store::{FlagStore, MemoryStore};
use vigil_watcher::types::{ChainId, Flag, FlagKind, RawLog, Severity, VaultWatch};
use vigil_watcher::wake::WakeSink;

const GLOBAL: &[u8] = include_bytes!("fixtures/global.json");
const HACKED_PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/hacked.json");

const SAFE: Address = address!("00000000000000000000000000000000000000a1");
const MODULE: Address = address!("00000000000000000000000000000000000000b1");

#[derive(Clone, Default)]
struct CountingWake(Arc<AtomicUsize>);

impl WakeSink for CountingWake {
    async fn wake(&self) -> Result<(), WakeError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

fn config(confirmations: u64, max_log_range: u64) -> WatcherConfig {
    WatcherConfig {
        chains: vec![ChainConfig {
            chain_id: 1,
            confirmations,
            block_time_secs: 12,
            max_log_range,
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
    }
}

fn watcher(
    cfg: &WatcherConfig,
    source: FixtureSource,
) -> (
    Watcher<FixtureSource, MemoryStore, CountingWake>,
    CountingWake,
) {
    let wake = CountingWake::default();
    (
        Watcher::new(cfg, source, MemoryStore::new(), wake.clone()).unwrap(),
        wake,
    )
}

async fn all_flags(w: &Watcher<FixtureSource, MemoryStore, CountingWake>) -> Vec<Flag> {
    w.store().flags_since(0, 1000).await.unwrap()
}

fn rep(byte: u8) -> Address {
    Address::repeat_byte(byte)
}

#[tokio::test]
async fn recorded_chain_yields_exactly_the_expected_flags() {
    let (mut w, _) = watcher(&config(12, 100), FixtureSource::from_json(GLOBAL).unwrap());
    let report = w.tick(1, 1_000).await.unwrap();
    assert_eq!((report.from_block, report.to_block), (900, 988));

    let flags = all_flags(&w).await;
    let seen: Vec<(Address, FlagKind, Severity)> = flags
        .iter()
        .map(|f| (f.flag.address, f.flag.kind, f.severity))
        .collect();
    assert_eq!(
        seen,
        vec![
            (rep(0xc1), FlagKind::ProxyUpgrade, Severity::Caution),
            (rep(0xc2), FlagKind::OwnershipChange, Severity::Caution),
            (rep(0xdd), FlagKind::TransferBurst, Severity::Red),
            (rep(0xd2), FlagKind::TransferBurst, Severity::Red),
        ]
    );
    assert!(flags.windows(2).all(|p| p[0].id < p[1].id));
    assert!(
        flags
            .iter()
            .all(|f| f.flag.chain_id == 1 && f.flag.tx_hash.is_some())
    );
    assert!(flags.iter().all(|f| f.published_at == 1_000));
}

#[tokio::test]
async fn poisoning_style_bursts_never_flag_real_addresses() {
    let (mut w, _) = watcher(&config(12, 100), FixtureSource::from_json(GLOBAL).unwrap());
    w.tick(1, 1).await.unwrap();
    let flagged: Vec<Address> = all_flags(&w).await.iter().map(|f| f.flag.address).collect();
    // The zero-value token, the recipient and the holders are never subjects.
    assert!(!flagged.contains(&rep(0xbb)));
    assert!(!flagged.contains(&rep(0x99)));
    assert!(!flagged.contains(&rep(0x01)));
}

#[tokio::test]
async fn rescanning_adds_nothing_and_blocks_are_confirmed_first() {
    let source = FixtureSource::from_json(GLOBAL).unwrap();
    let (mut w, _) = watcher(&config(12, 100), source);
    w.tick(1, 1).await.unwrap();
    let before = all_flags(&w).await.len();

    // Nothing new to read: head has not moved.
    let idle = w.tick(1, 2).await.unwrap();
    assert_eq!(idle.new_flags, 0);
    assert_eq!(all_flags(&w).await.len(), before);
}

#[tokio::test]
async fn a_block_inside_the_confirmation_depth_is_not_read() {
    let source = FixtureSource::from_json(GLOBAL).unwrap();
    let (mut w, _) = watcher(&config(12, 100), source);
    w.tick(1, 1).await.unwrap();
    assert!(
        all_flags(&w)
            .await
            .iter()
            .all(|f| f.flag.block_number <= 988)
    );

    // The fixture has an Upgraded log at 995; it appears once the head reaches 1007.
    let (mut w2, _) = watcher(&config(12, 100), FixtureSource::from_json(GLOBAL).unwrap());
    w2.tick(1, 1).await.unwrap();
    w2.source().set_head(1, 1_007);
    let report = w2.tick(1, 3_700).await.unwrap();
    assert_eq!(report.new_flags, 1);
    let last = all_flags(&w2).await.pop().unwrap();
    assert_eq!(
        (last.flag.address, last.flag.block_number),
        (rep(0xc1), 995)
    );
}

#[tokio::test]
async fn range_limits_are_learned_and_respected() {
    let source = FixtureSource::from_json(GLOBAL).unwrap();
    // The configured span is ten times what the provider accepts.
    let (mut w, _) = watcher(&config(12, 1_000), source);
    w.tick(1, 1).await.unwrap();
    assert_eq!(all_flags(&w).await.len(), 4);

    let queries = w.source().queries();
    let accepted: Vec<&LogQuery> = queries
        .iter()
        .map(|(_, q)| q)
        .filter(|q| q.span() <= 100)
        .collect();
    // After the first rejections no request is wider than 125 blocks, and the scan covers 900..=988.
    let last_wide = queries.iter().rposition(|(_, q)| q.span() > 100).unwrap();
    assert!(
        queries[last_wide + 1..]
            .iter()
            .all(|(_, q)| q.span() <= 100)
    );
    assert!(accepted.iter().any(|q| q.to_block == 988));
}

#[tokio::test]
async fn blocks_per_tick_bounds_catch_up_and_the_cursor_resumes() {
    let mut cfg = config(12, 100);
    cfg.chains[0].max_blocks_per_tick = 30;
    let (mut w, _) = watcher(&cfg, FixtureSource::from_json(GLOBAL).unwrap());
    let first = w.tick(1, 1).await.unwrap();
    assert_eq!((first.from_block, first.to_block), (900, 929));
    let second = w.tick(1, 2).await.unwrap();
    assert_eq!((second.from_block, second.to_block), (930, 959));
    while w.tick(1, 3).await.unwrap().to_block < 988 {}
    // Same four flags as a single pass, despite the burst straddling tick boundaries.
    assert_eq!(all_flags(&w).await.len(), 4);
}

#[tokio::test]
async fn a_restarted_watcher_resumes_from_the_stored_cursor_without_duplicates() {
    let mut cfg = config(12, 100);
    cfg.chains[0].max_blocks_per_tick = 40;
    let source = FixtureSource::from_json(GLOBAL).unwrap();
    let (mut first, _) = watcher(&cfg, source);
    first.tick(1, 1).await.unwrap();
    let cursor = first.store().cursor(1).await.unwrap().unwrap();
    assert_eq!(cursor.block_number, 939);

    // New process: fresh detector state, same store.
    let store = MemoryStore::new();
    let stored = first.store().flags_since(0, 100).await.unwrap();
    store
        .append_flags(stored.iter().map(|f| f.flag.clone()).collect(), 1)
        .await
        .unwrap();
    store.save_cursor(1, cursor).await.unwrap();
    let mut second = Watcher::new(
        &cfg,
        FixtureSource::from_json(GLOBAL).unwrap(),
        store,
        CountingWake::default(),
    )
    .unwrap();
    while second.tick(1, 2).await.unwrap().to_block < 988 {}

    let flags = second.store().flags_since(0, 100).await.unwrap();
    let burst_flags = flags
        .iter()
        .filter(|f| f.flag.kind == FlagKind::TransferBurst)
        .count();
    assert_eq!(burst_flags, 2);
    // The warm-up of the chain-wide scan reads back over the burst window, never past it.
    // Reading a token to confirm a drain is a separate, token-specific query.
    assert!(
        second
            .source()
            .queries()
            .iter()
            .filter(|(_, q)| q.addresses.is_empty())
            .all(|(_, q)| q.from_block >= 940 - 50)
    );
}

#[tokio::test]
async fn a_reorged_cursor_block_triggers_a_rescan_of_the_unsafe_range() {
    let source = FixtureSource::from_json(GLOBAL).unwrap();
    let (mut w, _) = watcher(&config(12, 100), source);
    w.tick(1, 1).await.unwrap();
    let before = all_flags(&w).await.len();

    // The block we stopped at is replaced, and a log appears in the replaced range.
    w.source().set_block_hash(1, 988, B256::repeat_byte(0xEE));
    w.source().push_log(
        1,
        RawLog {
            address: rep(0xc3),
            topics: vec![Upgraded::SIGNATURE_HASH, rep(0x22).into_word()],
            data: Bytes::new(),
            block_number: 980,
            tx_hash: B256::repeat_byte(0x77),
            log_index: 0,
        },
    );
    w.source().set_head(1, 1_001);
    let report = w.tick(1, 2).await.unwrap();
    assert!(
        report.from_block <= 980,
        "rescan started at {}",
        report.from_block
    );
    assert_eq!(all_flags(&w).await.len(), before + 1);
}

fn vault_source(expiration_ret: Option<U256>) -> FixtureSource {
    let calls = expiration_ret
        .map(|v| FixtureCall {
            to: MODULE,
            data: expiration_call_data(),
            returns: Bytes::from(v.abi_encode()),
            block: None,
        })
        .into_iter()
        .collect();
    FixtureSource::new(vec![FixtureChain {
        chain_id: 1,
        head: 1_000,
        max_log_range: 100,
        calls,
        ..FixtureChain::default()
    }])
}

fn vault_log(emitter: Address, topics: Vec<B256>, data: Vec<u8>, block: u64, index: u64) -> RawLog {
    RawLog {
        address: emitter,
        topics,
        data: data.into(),
        block_number: block,
        tx_hash: B256::repeat_byte(u8::try_from(index).unwrap() + 1),
        log_index: index,
    }
}

fn watch_vault(w: &Watcher<FixtureSource, MemoryStore, CountingWake>) {
    w.store().watch_vault(VaultWatch {
        chain_id: 1,
        safe: SAFE,
        delay_module: MODULE,
        expires_at: 10_000,
    });
}

#[tokio::test]
async fn vault_events_become_red_flags_on_the_safe() {
    let (mut w, _) = watcher(&config(12, 100), vault_source(Some(U256::from(86_400))));
    watch_vault(&w);
    let src = w.source();
    let queued = TransactionAdded {
        queueNonce: U256::ZERO,
        txHash: B256::repeat_byte(4),
        to: rep(5),
        value: U256::from(1),
        data: Bytes::new(),
        operation: 0,
    };
    src.push_log(
        1,
        vault_log(
            MODULE,
            vec![
                TransactionAdded::SIGNATURE_HASH,
                B256::ZERO,
                B256::repeat_byte(4),
            ],
            queued.encode_data(),
            950,
            0,
        ),
    );
    src.push_log(
        1,
        vault_log(
            MODULE,
            vec![TxCooldownSet::SIGNATURE_HASH],
            U256::from(0).abi_encode(),
            951,
            1,
        ),
    );
    src.push_log(
        1,
        vault_log(
            SAFE,
            vec![DisabledModule::SIGNATURE_HASH],
            rep(9).abi_encode(),
            952,
            2,
        ),
    );
    // Same events from an unwatched contract are ignored.
    src.push_log(
        1,
        vault_log(
            rep(0xEE),
            vec![TxCooldownSet::SIGNATURE_HASH],
            U256::from(0).abi_encode(),
            953,
            3,
        ),
    );

    w.tick(1, 1).await.unwrap();
    let flags = all_flags(&w).await;
    let kinds: Vec<_> = flags
        .iter()
        .map(|f| (f.flag.address, f.flag.kind))
        .collect();
    assert_eq!(
        kinds,
        vec![
            (SAFE, FlagKind::VaultTxQueued),
            (SAFE, FlagKind::VaultConfigChange),
            (SAFE, FlagKind::VaultConfigChange),
        ]
    );
    assert!(flags.iter().all(|f| f.severity == Severity::Red));
    // The block of the queued item is read for the time it carries.
    let FlagFacts::VaultTxQueued(queued) = &flags[0].flag.facts else {
        panic!("not a queued item");
    };
    assert_eq!(queued.queued_at, 1_700_000_000 + 950 * 12);
    assert_eq!(queued.to, rep(5));
    // Every configuration change is its own flag, so a harmless one cannot hide a later one.
    let FlagFacts::VaultConfigChange(change) = &flags[1].flag.facts else {
        panic!("not a config change");
    };
    assert_eq!(change.change, VaultChange::DelayCooldownSet);
    let FlagFacts::VaultConfigChange(change) = &flags[2].flag.facts else {
        panic!("not a config change");
    };
    assert_eq!(change.change, VaultChange::SafeModuleDisabled);
}

#[tokio::test]
async fn a_vault_that_keeps_queueing_stops_waking_devices_but_keeps_flagging() {
    let (mut w, wake) = watcher(&config(12, 100), vault_source(Some(U256::from(86_400))));
    watch_vault(&w);
    let base = Instant::now();
    for i in 0..6_u64 {
        let head = 1_000 + 100 * (i + 1);
        w.source().set_head(1, head);
        let nonce = B256::from(U256::from(i));
        let queued = TransactionAdded {
            queueNonce: U256::from(i),
            txHash: B256::repeat_byte(4),
            to: rep(5),
            value: U256::from(1),
            data: Bytes::new(),
            operation: 0,
        };
        w.source().push_log(
            1,
            vault_log(
                MODULE,
                vec![
                    TransactionAdded::SIGNATURE_HASH,
                    nonce,
                    B256::repeat_byte(4),
                ],
                queued.encode_data(),
                head - 20,
                i,
            ),
        );
        w.tick(1, 100 + i).await.unwrap();
        w.deliver_wake(base + Duration::from_secs(20 * (i + 1)))
            .await;
    }

    assert_eq!(all_flags(&w).await.len(), 6);
    assert_eq!(wake.0.load(Ordering::SeqCst), 3);
    // The refused flags are not forgotten: one wake follows when the hour has passed.
    w.release_deferred_wakes(100 + 3_599);
    w.deliver_wake(base + Duration::from_secs(3_000)).await;
    assert_eq!(wake.0.load(Ordering::SeqCst), 3);
    w.release_deferred_wakes(100 + 3_600);
    w.deliver_wake(base + Duration::from_secs(3_100)).await;
    assert_eq!(wake.0.load(Ordering::SeqCst), 4);
}

#[tokio::test]
async fn zero_expiration_is_flagged_from_state_and_from_events() {
    // Existing state: the module already has txExpiration == 0 when it is first watched.
    let (mut w, _) = watcher(&config(12, 100), vault_source(Some(U256::ZERO)));
    watch_vault(&w);
    w.tick(1, 1).await.unwrap();
    let kinds: Vec<_> = all_flags(&w).await.iter().map(|f| f.flag.kind).collect();
    assert_eq!(kinds, vec![FlagKind::VaultNoExpiry]);
    // The state is read once per vault, not every tick.
    w.tick(1, 2).await.unwrap();
    assert_eq!(all_flags(&w).await.len(), 1);

    // Later change to zero.
    let (mut w, _) = watcher(&config(12, 100), vault_source(Some(U256::from(1))));
    watch_vault(&w);
    w.source().push_log(
        1,
        vault_log(
            MODULE,
            vec![TxExpirationSet::SIGNATURE_HASH],
            U256::ZERO.abi_encode(),
            960,
            0,
        ),
    );
    w.tick(1, 1).await.unwrap();
    let kinds: Vec<_> = all_flags(&w).await.iter().map(|f| f.flag.kind).collect();
    assert_eq!(
        kinds,
        vec![FlagKind::VaultConfigChange, FlagKind::VaultNoExpiry]
    );
}

#[tokio::test]
async fn expired_watch_entries_are_not_scanned() {
    let (mut w, _) = watcher(&config(12, 100), vault_source(None));
    w.store().watch_vault(VaultWatch {
        chain_id: 1,
        safe: SAFE,
        delay_module: MODULE,
        expires_at: 500,
    });
    w.source().push_log(
        1,
        vault_log(
            MODULE,
            vec![TxCooldownSet::SIGNATURE_HASH],
            U256::from(5).abi_encode(),
            950,
            0,
        ),
    );
    w.tick(1, 1_000).await.unwrap();
    assert!(all_flags(&w).await.is_empty());
    assert!(
        w.source()
            .queries()
            .iter()
            .all(|(_, q)| !q.addresses.contains(&MODULE))
    );
}

#[tokio::test]
async fn hacked_list_flags_once_and_a_bad_list_adds_nothing() {
    let mut cfg = config(12, 100);
    cfg.hacked_list_path = Some(HACKED_PATH.into());
    let (mut w, _) = watcher(&cfg, vault_source(None));
    assert_eq!(w.sync_hacked_list(5).await.unwrap(), 1);
    assert_eq!(w.sync_hacked_list(6).await.unwrap(), 0);
    let flags = all_flags(&w).await;
    assert_eq!(flags.len(), 1);
    assert_eq!(flags[0].flag.kind, FlagKind::HackedList);
    assert_eq!(flags[0].severity, Severity::Red);
    assert_eq!(flags[0].flag.chain_id, 1);

    cfg.hacked_list_path = Some("tests/fixtures/missing.json".into());
    let (mut broken, _) = watcher(&cfg, vault_source(None));
    assert_eq!(broken.sync_hacked_list(5).await.unwrap(), 0);
    assert!(all_flags(&broken).await.is_empty());
}

#[tokio::test]
async fn wakes_are_coalesced_to_one_per_interval() {
    let (mut w, wake) = watcher(&config(12, 100), FixtureSource::from_json(GLOBAL).unwrap());
    let base = Instant::now();
    w.deliver_wake(base).await;
    assert_eq!(wake.0.load(Ordering::SeqCst), 0);

    w.tick(1, 1).await.unwrap();
    w.deliver_wake(base).await;
    assert_eq!(wake.0.load(Ordering::SeqCst), 1);

    // More flags inside the interval wait for its end.
    w.source().set_head(1, 1_007);
    w.tick(1, 3_700).await.unwrap();
    w.deliver_wake(base + Duration::from_secs(3)).await;
    assert_eq!(wake.0.load(Ordering::SeqCst), 1);
    assert_eq!(w.next_wake_deadline(), Some(base + Duration::from_secs(10)));
    w.deliver_wake(base + Duration::from_secs(10)).await;
    assert_eq!(wake.0.load(Ordering::SeqCst), 2);
}

struct Failing(SourceError);

impl ChainSource for Failing {
    async fn chain_head(&self, _: ChainId) -> Result<u64, SourceError> {
        Err(self.0.clone())
    }
    async fn block_hash(&self, _: ChainId, _: u64) -> Result<Option<B256>, SourceError> {
        Err(self.0.clone())
    }
    async fn logs(&self, _: ChainId, _: &LogQuery) -> Result<Vec<RawLog>, SourceError> {
        Err(self.0.clone())
    }
    async fn call(&self, _: ChainId, _: Address, _: Bytes) -> Result<Bytes, SourceError> {
        Err(self.0.clone())
    }
    async fn call_at(
        &self,
        _: ChainId,
        _: Address,
        _: Bytes,
        _: u64,
    ) -> Result<Bytes, SourceError> {
        Err(self.0.clone())
    }
    async fn storage_at(
        &self,
        _: ChainId,
        _: Address,
        _: B256,
        _: u64,
    ) -> Result<B256, SourceError> {
        Err(self.0.clone())
    }
    async fn block_timestamp(&self, _: ChainId, _: u64) -> Result<Option<u64>, SourceError> {
        Err(self.0.clone())
    }
    async fn transaction(&self, _: ChainId, _: B256) -> Result<Option<TxInfo>, SourceError> {
        Err(self.0.clone())
    }
}

#[tokio::test]
async fn fallback_is_used_for_outages_but_not_for_range_rejections() {
    let down = FallbackSource::new(Failing(SourceError::Transport), vault_source(None));
    assert_eq!(down.chain_head(1).await, Ok(1_000));
    assert_eq!(
        down.block_hash(1, 10).await,
        Ok(Some(derived_block_hash(1, 10)))
    );

    let too_wide = FallbackSource::new(Failing(SourceError::RangeTooLarge), vault_source(None));
    let query = LogQuery {
        from_block: 1,
        to_block: 2,
        addresses: vec![],
        topic0: vec![],
    };
    assert_eq!(
        too_wide.logs(1, &query).await,
        Err(SourceError::RangeTooLarge)
    );
}

#[tokio::test]
async fn a_chain_with_no_fallback_reports_the_primary_failure() {
    let alone = FallbackSource::new(
        Failing(SourceError::Transport),
        FixtureSource::new(Vec::new()),
    );
    assert_eq!(alone.chain_head(1).await, Err(SourceError::Transport));
}

#[test]
fn recorded_topics_match_the_decoder_signatures() {
    use vigil_watcher::events::{AdminChanged, OwnershipTransferred, Transfer};
    let expected = [
        (
            Upgraded::SIGNATURE_HASH,
            "0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b",
        ),
        (
            OwnershipTransferred::SIGNATURE_HASH,
            "0x8be0079c531659141344cd1fd0a4f28419497f9722a3daafe3b4186f6b6457e0",
        ),
        (
            Transfer::SIGNATURE_HASH,
            "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef",
        ),
        (
            AdminChanged::SIGNATURE_HASH,
            "0x7e644d79422f17c01e4894b5f4f588d331ebfa28653d42ae832dc59e38c9798f",
        ),
    ];
    for (hash, hex) in expected {
        assert_eq!(format!("{hash:#x}"), hex);
    }
}

const TOKEN: Address = address!("00000000000000000000000000000000000000aa");
const DRAINER: Address = address!("00000000000000000000000000000000000000dd");
const ATTACKER: Address = address!("00000000000000000000000000000000000000ee");
const WHOLE_TOKEN: u64 = 1_000_000;

fn drain_chain() -> FixtureSource {
    let source = FixtureSource::new(vec![FixtureChain {
        chain_id: 1,
        head: 1_000,
        max_log_range: 100,
        ..FixtureChain::default()
    }]);
    source.push_call(
        1,
        FixtureCall {
            to: TOKEN,
            data: Bytes::from(vec![0x31, 0x3c, 0xe5, 0x67]),
            returns: Bytes::from(U256::from(6).abi_encode()),
            block: None,
        },
    );
    source
}

/// Owner `i` is drained to the attacker in block `block`. The balance is read 100 blocks before
/// the first drained block, 921 here.
fn drain_owner(source: &FixtureSource, i: u8, block: u64, held: u64) {
    use alloy_sol_types::SolCall;
    let owner = rep(i);
    source.push_log(
        1,
        RawLog {
            address: TOKEN,
            topics: vec![
                vigil_watcher::events::Transfer::SIGNATURE_HASH,
                owner.into_word(),
                ATTACKER.into_word(),
            ],
            data: Bytes::from(U256::from(5).abi_encode()),
            block_number: block,
            tx_hash: B256::repeat_byte(i),
            log_index: u64::from(i),
        },
    );
    source.set_transaction(
        1,
        B256::repeat_byte(i),
        TxInfo {
            from: ATTACKER,
            to: Some(DRAINER),
        },
    );
    alloy_sol_types::sol! { function balanceOf(address owner) external view returns (uint256); }
    source.push_call(
        1,
        FixtureCall {
            to: TOKEN,
            data: balanceOfCall { owner }.abi_encode().into(),
            returns: Bytes::from(U256::from(held).abi_encode()),
            block: Some(821),
        },
    );
}

fn burst_flags(flags: &[Flag]) -> Vec<&Flag> {
    flags
        .iter()
        .filter(|f| f.flag.kind == FlagKind::TransferBurst)
        .collect()
}

#[tokio::test]
async fn the_recorded_drain_reports_victims_recipients_and_its_span() {
    let (mut w, _) = watcher(&config(12, 100), FixtureSource::from_json(GLOBAL).unwrap());
    w.tick(1, 1_000).await.unwrap();
    let flags = all_flags(&w).await;
    let burst = burst_flags(&flags);
    assert_eq!(burst.len(), 2);
    assert_eq!(
        burst[0].flag.facts,
        FlagFacts::TransferBurst(BurstFacts {
            victims: 5,
            window_seconds: 4 * 12,
            recipients: 1
        })
    );
}

#[tokio::test]
async fn a_drain_is_attributed_to_the_contract_that_pulled_the_funds() {
    // The token only held the balances; flagging it would put a hacked-token alert on every
    // holder of a token that did nothing wrong.
    let (mut w, _) = watcher(&config(12, 100), FixtureSource::from_json(GLOBAL).unwrap());
    w.tick(1, 1_000).await.unwrap();
    let flags = all_flags(&w).await;
    let burst = burst_flags(&flags);
    assert!(burst.iter().all(|f| f.flag.address != rep(0xaa)));
    assert_eq!(burst[0].flag.address, rep(0xdd));
}

#[tokio::test]
async fn wallets_funded_for_the_occasion_never_make_a_burst() {
    let source = drain_chain();
    for i in 1..=8u8 {
        drain_owner(&source, i, 920 + u64::from(i), 0);
    }
    let (mut w, _) = watcher(&config(12, 100), source);
    w.tick(1, 1).await.unwrap();
    assert!(burst_flags(&all_flags(&w).await).is_empty());
}

#[tokio::test]
async fn a_drain_that_keeps_growing_is_published_again_only_when_it_doubles() {
    let source = drain_chain();
    source.set_head(1, 942);
    for i in 1..=5u8 {
        drain_owner(&source, i, 920 + u64::from(i), 2 * WHOLE_TOKEN);
    }
    let (mut w, _) = watcher(&config(12, 100), source);
    w.tick(1, 1).await.unwrap();
    assert_eq!(burst_flags(&all_flags(&w).await).len(), 1);

    // Four more victims is nine: not yet twice five.
    for i in 6..=9u8 {
        drain_owner(w.source(), i, 930 + u64::from(i), 2 * WHOLE_TOKEN);
    }
    w.source().set_head(1, 960);
    w.tick(1, 2).await.unwrap();
    assert_eq!(burst_flags(&all_flags(&w).await).len(), 1);

    // The tenth is twice five.
    drain_owner(w.source(), 10, 955, 2 * WHOLE_TOKEN);
    w.source().set_head(1, 970);
    w.tick(1, 3).await.unwrap();
    let flags = all_flags(&w).await;
    let burst = burst_flags(&flags);
    assert_eq!(burst.len(), 2);
    assert!(matches!(
        burst[1].flag.facts,
        FlagFacts::TransferBurst(BurstFacts { victims: 10, .. })
    ));
}

#[tokio::test]
async fn an_upgrade_names_the_implementation_it_replaced() {
    let source = FixtureSource::new(vec![FixtureChain {
        chain_id: 1,
        head: 1_000,
        max_log_range: 100,
        ..FixtureChain::default()
    }]);
    source.push_log(
        1,
        RawLog {
            address: rep(0xc1),
            topics: vec![Upgraded::SIGNATURE_HASH, rep(0x22).into_word()],
            data: Bytes::new(),
            block_number: 950,
            tx_hash: B256::repeat_byte(0x77),
            log_index: 0,
        },
    );
    source.push_storage(
        1,
        vigil_watcher::fixture::FixtureStorage {
            address: rep(0xc1),
            slot: vigil_watcher::events::IMPLEMENTATION_SLOT,
            block: 949,
            value: rep(0x11).into_word(),
        },
    );
    let (mut w, _) = watcher(&config(12, 100), source);
    w.tick(1, 1).await.unwrap();
    let flags = all_flags(&w).await;
    assert_eq!(
        flags[0].flag.facts,
        FlagFacts::ProxyUpgrade(UpgradeFacts {
            previous_implementation: Some(rep(0x11)),
            new_implementation: Some(rep(0x22)),
        })
    );
}

#[tokio::test]
async fn a_chain_with_no_cursor_and_no_start_begins_at_the_confirmed_head() {
    let mut cfg = config(12, 100);
    cfg.chains[0].start_block = None;
    let (mut w, _) = watcher(&cfg, FixtureSource::from_json(GLOBAL).unwrap());
    let report = w.tick(1, 1_000).await.unwrap();
    assert_eq!((report.from_block, report.to_block), (988, 988));
    // Without a stored cursor every later tick would start past the head and never move.
    let cursor = w.store().cursor(1).await.unwrap().unwrap();
    assert_eq!(cursor.block_number, 988);
}

#[tokio::test]
async fn a_cancel_through_another_module_is_flagged_from_the_delay_counter() {
    let (mut w, _) = watcher(&config(12, 100), vault_source(Some(U256::from(86_400))));
    watch_vault(&w);
    let src = w.source();
    let nonce_at = |block: u64, nonce: u64| FixtureCall {
        to: MODULE,
        data: tx_nonce_call_data(),
        returns: Bytes::from(U256::from(nonce).abi_encode()),
        block: Some(block),
    };
    // The Delay emits nothing when its txNonce is set; only the Safe reports the module call.
    let canceller = rep(7);
    for (block, nonce) in [(959, 3), (960, 5), (969, 5), (970, 6)] {
        src.push_call(1, nonce_at(block, nonce));
    }
    src.push_log(
        1,
        vault_log(
            SAFE,
            vec![
                ExecutionFromModuleSuccess::SIGNATURE_HASH,
                B256::left_padding_from(canceller.as_slice()),
            ],
            Vec::new(),
            960,
            0,
        ),
    );
    // The Delay running an item also moves txNonce; that is an execution, not a cancel.
    src.push_log(
        1,
        vault_log(
            SAFE,
            vec![
                ExecutionFromModuleSuccess::SIGNATURE_HASH,
                B256::left_padding_from(MODULE.as_slice()),
            ],
            Vec::new(),
            970,
            1,
        ),
    );

    w.tick(1, 1).await.unwrap();
    let flags = all_flags(&w).await;
    assert_eq!(flags.len(), 1);
    let FlagFacts::VaultConfigChange(change) = &flags[0].flag.facts else {
        panic!("not a config change");
    };
    assert_eq!(change.change, VaultChange::DelayNonceSet);
    assert_eq!(change.value.as_deref(), Some("5"));
    assert_eq!(flags[0].flag.block_number, 960);
}

type Hook = Box<dyn Fn(&FixtureSource, &LogQuery) + Send + Sync>;

/// A source that lets a test change the chain, or stall one kind of read, while a tick runs.
struct Tamper {
    inner: FixtureSource,
    on_logs: Hook,
    /// Reads of the window of this token never answer while the flag is set.
    stall_token_reads: Arc<AtomicBool>,
}

impl Tamper {
    fn new(inner: FixtureSource) -> Self {
        Self {
            inner,
            on_logs: Box::new(|_, _| {}),
            stall_token_reads: Arc::default(),
        }
    }
}

impl ChainSource for Tamper {
    async fn chain_head(&self, c: ChainId) -> Result<u64, SourceError> {
        self.inner.chain_head(c).await
    }
    async fn block_hash(&self, c: ChainId, n: u64) -> Result<Option<B256>, SourceError> {
        self.inner.block_hash(c, n).await
    }
    async fn logs(&self, c: ChainId, q: &LogQuery) -> Result<Vec<RawLog>, SourceError> {
        if self.stall_token_reads.load(Ordering::SeqCst) && q.addresses == [TOKEN] {
            std::future::pending::<()>().await;
        }
        let logs = self.inner.logs(c, q).await;
        (self.on_logs)(&self.inner, q);
        logs
    }
    async fn call(&self, c: ChainId, to: Address, data: Bytes) -> Result<Bytes, SourceError> {
        self.inner.call(c, to, data).await
    }
    async fn call_at(
        &self,
        c: ChainId,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> Result<Bytes, SourceError> {
        self.inner.call_at(c, to, data, block).await
    }
    async fn storage_at(
        &self,
        c: ChainId,
        a: Address,
        slot: B256,
        block: u64,
    ) -> Result<B256, SourceError> {
        self.inner.storage_at(c, a, slot, block).await
    }
    async fn block_timestamp(&self, c: ChainId, n: u64) -> Result<Option<u64>, SourceError> {
        self.inner.block_timestamp(c, n).await
    }
    async fn transaction(&self, c: ChainId, h: B256) -> Result<Option<TxInfo>, SourceError> {
        self.inner.transaction(c, h).await
    }
}

/// A store whose next appends fail.
#[derive(Default)]
struct Flaky {
    inner: MemoryStore,
    failing_appends: AtomicUsize,
}

impl FlagStore for Flaky {
    async fn append_flags(
        &self,
        flags: Vec<vigil_watcher::types::NewFlag>,
        published_at: u64,
    ) -> Result<Vec<Flag>, vigil_watcher::error::StoreError> {
        if self
            .failing_appends
            .try_update(Ordering::SeqCst, Ordering::SeqCst, |n| n.checked_sub(1))
            .is_ok()
        {
            return Err(vigil_watcher::error::StoreError::Unavailable);
        }
        self.inner.append_flags(flags, published_at).await
    }
    async fn flags_since(
        &self,
        since: u64,
        limit: usize,
    ) -> Result<Vec<Flag>, vigil_watcher::error::StoreError> {
        self.inner.flags_since(since, limit).await
    }
    async fn cursor(
        &self,
        chain_id: ChainId,
    ) -> Result<Option<vigil_watcher::types::Cursor>, vigil_watcher::error::StoreError> {
        self.inner.cursor(chain_id).await
    }
    async fn save_cursor(
        &self,
        chain_id: ChainId,
        cursor: vigil_watcher::types::Cursor,
    ) -> Result<(), vigil_watcher::error::StoreError> {
        self.inner.save_cursor(chain_id, cursor).await
    }
    async fn active_vaults(
        &self,
        chain_id: ChainId,
        now: u64,
    ) -> Result<Vec<VaultWatch>, vigil_watcher::error::StoreError> {
        self.inner.active_vaults(chain_id, now).await
    }
}

fn drained_five() -> FixtureSource {
    let source = drain_chain();
    source.set_head(1, 942);
    for i in 1..=5u8 {
        drain_owner(&source, i, 920 + u64::from(i), 2 * WHOLE_TOKEN);
    }
    source
}

#[tokio::test]
async fn a_burst_whose_flag_was_not_stored_is_published_by_the_next_tick() {
    let store = Flaky::default();
    store.failing_appends.store(1, Ordering::SeqCst);
    let mut w = Watcher::new(
        &config(12, 100),
        Tamper::new(drained_five()),
        store,
        CountingWake::default(),
    )
    .unwrap();
    assert!(w.tick(1, 1).await.is_err());
    w.tick(1, 2).await.unwrap();

    let flags = w.store().flags_since(0, 100).await.unwrap();
    assert_eq!(burst_flags(&flags).len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_candidate_survives_a_tick_that_runs_out_of_time_while_reading_it() {
    let tamper = Tamper::new(drained_five());
    let stall = Arc::clone(&tamper.stall_token_reads);
    let mut w = Watcher::new(
        &config(12, 100),
        tamper,
        MemoryStore::new(),
        CountingWake::default(),
    )
    .unwrap()
    .with_tick_limits(Duration::from_secs(20), Duration::from_secs(5));

    // The blocks read before verification stalled are kept; the candidate waits in the queue.
    stall.store(true, Ordering::SeqCst);
    w.tick(1, 1).await.unwrap();
    assert!(burst_flags(&all_tamper_flags(&w).await).is_empty());

    // Queued candidates are read on the next tick that scans, so the chain moves on first.
    stall.store(false, Ordering::SeqCst);
    w.source().inner.set_head(1, 950);
    w.tick(1, 2).await.unwrap();
    assert_eq!(burst_flags(&all_tamper_flags(&w).await).len(), 1);
}

async fn all_tamper_flags(w: &Watcher<Tamper, MemoryStore, CountingWake>) -> Vec<Flag> {
    w.store().flags_since(0, 1000).await.unwrap()
}

#[tokio::test]
async fn the_saved_block_hash_is_the_one_read_before_the_logs() {
    // A reorg between the logs and the hash read must not tie the new chain's hash to logs of
    // the old one: the stored hash is then stale, and the next tick rescans.
    let source = FixtureSource::from_json(GLOBAL).unwrap();
    let mut tamper = Tamper::new(source);
    tamper.on_logs = Box::new(|chain, query| {
        if query.to_block == 988 {
            chain.set_block_hash(1, 988, B256::repeat_byte(0xEE));
        }
    });
    let mut w = Watcher::new(
        &config(12, 100),
        tamper,
        MemoryStore::new(),
        CountingWake::default(),
    )
    .unwrap();
    w.tick(1, 1).await.unwrap();

    let saved = w.store().cursor(1).await.unwrap().unwrap();
    assert_eq!(saved.block_number, 988);
    assert_eq!(saved.block_hash, derived_block_hash(1, 988));
}

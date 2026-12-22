//! A slow, failing or hanging provider on one chain must not hold back the others, and a tick
//! must keep the progress it made. Virtual time only: no network, no real sleeping.
#![allow(
    clippy::unwrap_used,
    reason = "helpers in an integration test; a failure should abort the test"
)]

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use alloy_primitives::{Address, B256, Bytes};
use alloy_sol_types::SolEvent;
use vigil_watcher::Watcher;
use vigil_watcher::config::{BurstSettings, ChainConfig, WatcherConfig};
use vigil_watcher::error::{SourceError, StoreError, WakeError};
use vigil_watcher::events::Upgraded;
use vigil_watcher::fixture::{FixtureChain, FixtureSource};
use vigil_watcher::provider::{RetryPolicy, with_range_retry};
use vigil_watcher::source::{ChainSource, LogQuery, TxInfo};
use vigil_watcher::store::{FlagStore, MemoryStore};
use vigil_watcher::types::{ChainId, Cursor, Flag, NewFlag, RawLog, VaultWatch};
use vigil_watcher::wake::WakeSink;

struct Quiet;

#[derive(Clone, Default)]
struct Counting(Arc<AtomicUsize>);

impl WakeSink for Counting {
    async fn wake(&self) -> Result<(), WakeError> {
        self.0.fetch_add(1, Ordering::SeqCst);
        Ok(())
    }
}

/// A store whose cursor write takes longer than a tick may last.
#[derive(Clone)]
struct SlowCursor(Shared, Duration);

impl FlagStore for SlowCursor {
    async fn append_flags(
        &self,
        flags: Vec<NewFlag>,
        published_at: u64,
    ) -> Result<Vec<Flag>, StoreError> {
        self.0.append_flags(flags, published_at).await
    }
    async fn flags_since(&self, since: u64, limit: usize) -> Result<Vec<Flag>, StoreError> {
        self.0.flags_since(since, limit).await
    }
    async fn cursor(&self, chain_id: ChainId) -> Result<Option<Cursor>, StoreError> {
        self.0.cursor(chain_id).await
    }
    async fn save_cursor(&self, chain_id: ChainId, cursor: Cursor) -> Result<(), StoreError> {
        tokio::time::sleep(self.1).await;
        self.0.save_cursor(chain_id, cursor).await
    }
    async fn active_vaults(
        &self,
        chain_id: ChainId,
        now: u64,
    ) -> Result<Vec<VaultWatch>, StoreError> {
        self.0.active_vaults(chain_id, now).await
    }
}

impl WakeSink for Quiet {
    async fn wake(&self) -> Result<(), WakeError> {
        Ok(())
    }
}

/// A store the test can read after the watcher has taken its own handle.
#[derive(Clone, Default)]
struct Shared(Arc<MemoryStore>);

impl FlagStore for Shared {
    async fn append_flags(
        &self,
        flags: Vec<NewFlag>,
        published_at: u64,
    ) -> Result<Vec<Flag>, StoreError> {
        self.0.append_flags(flags, published_at).await
    }
    async fn flags_since(&self, since: u64, limit: usize) -> Result<Vec<Flag>, StoreError> {
        self.0.flags_since(since, limit).await
    }
    async fn cursor(&self, chain_id: ChainId) -> Result<Option<Cursor>, StoreError> {
        self.0.cursor(chain_id).await
    }
    async fn save_cursor(&self, chain_id: ChainId, cursor: Cursor) -> Result<(), StoreError> {
        self.0.save_cursor(chain_id, cursor).await
    }
    async fn active_vaults(
        &self,
        chain_id: ChainId,
        now: u64,
    ) -> Result<Vec<VaultWatch>, StoreError> {
        self.0.active_vaults(chain_id, now).await
    }
}

#[derive(Default)]
struct Script {
    /// `chain_head` never answers.
    hung: HashSet<ChainId>,
    /// Every call fails with this error.
    failing: HashMap<ChainId, SourceError>,
    /// `logs` fails with this error for a span above the limit.
    span_limit: Option<(u64, SourceError)>,
    /// `logs` fails with a transport error from this block on.
    logs_fail_from: Option<u64>,
    /// Every `logs` call takes this long.
    logs_latency: Duration,
    /// `storage_at` fails with a timeout.
    storage_times_out: bool,
    /// The first `chain_head` call on these chains panics.
    panics_once: HashSet<ChainId>,
}

#[derive(Clone)]
struct Scripted {
    inner: Arc<FixtureSource>,
    script: Arc<Script>,
    heads: Arc<Mutex<HashMap<ChainId, usize>>>,
    storage_reads: Arc<AtomicUsize>,
}

impl Scripted {
    fn new(chains: Vec<FixtureChain>, script: Script) -> Self {
        Self {
            inner: Arc::new(FixtureSource::new(chains)),
            script: Arc::new(script),
            heads: Arc::default(),
            storage_reads: Arc::default(),
        }
    }

    fn head_calls(&self, chain_id: ChainId) -> usize {
        self.heads
            .lock()
            .unwrap()
            .get(&chain_id)
            .copied()
            .unwrap_or(0)
    }

    fn fails(&self, chain_id: ChainId) -> Result<(), SourceError> {
        self.script
            .failing
            .get(&chain_id)
            .map_or(Ok(()), |e| Err(e.clone()))
    }
}

impl ChainSource for Scripted {
    async fn chain_head(&self, chain_id: ChainId) -> Result<u64, SourceError> {
        let calls = {
            let mut heads = self.heads.lock().unwrap();
            let calls = heads.entry(chain_id).or_default();
            *calls += 1;
            *calls
        };
        assert!(
            !(calls == 1 && self.script.panics_once.contains(&chain_id)),
            "scripted panic"
        );
        if self.script.hung.contains(&chain_id) {
            std::future::pending::<()>().await;
        }
        self.fails(chain_id)?;
        self.inner.chain_head(chain_id).await
    }
    async fn block_hash(&self, c: ChainId, n: u64) -> Result<Option<B256>, SourceError> {
        self.inner.block_hash(c, n).await
    }
    async fn logs(&self, c: ChainId, q: &LogQuery) -> Result<Vec<RawLog>, SourceError> {
        tokio::time::sleep(self.script.logs_latency).await;
        if let Some((limit, error)) = &self.script.span_limit
            && q.span() > *limit
        {
            return Err(error.clone());
        }
        if self
            .script
            .logs_fail_from
            .is_some_and(|from| q.to_block >= from)
        {
            return Err(SourceError::Transport);
        }
        self.inner.logs(c, q).await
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
        self.storage_reads.fetch_add(1, Ordering::SeqCst);
        if self.script.storage_times_out {
            return Err(SourceError::Timeout);
        }
        self.inner.storage_at(c, a, slot, block).await
    }
    async fn block_timestamp(&self, c: ChainId, n: u64) -> Result<Option<u64>, SourceError> {
        self.inner.block_timestamp(c, n).await
    }
    async fn transaction(&self, c: ChainId, h: B256) -> Result<Option<TxInfo>, SourceError> {
        self.inner.transaction(c, h).await
    }
}

fn chain(chain_id: ChainId, head: u64) -> FixtureChain {
    FixtureChain {
        chain_id,
        head,
        max_log_range: 100_000,
        ..FixtureChain::default()
    }
}

fn chain_config(chain_id: ChainId, max_log_range: u64, max_blocks_per_tick: u64) -> ChainConfig {
    ChainConfig {
        chain_id,
        confirmations: 3,
        block_time_secs: 2,
        max_log_range,
        max_blocks_per_tick,
        start_block: Some(1_000),
        rpc_url: None,
        fallback_rpc_url: None,
    }
}

fn config(chains: Vec<ChainConfig>) -> WatcherConfig {
    WatcherConfig {
        chains,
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

fn upgraded(n: u64) -> RawLog {
    RawLog {
        address: Address::repeat_byte(0xc1),
        topics: vec![
            Upgraded::SIGNATURE_HASH,
            Address::repeat_byte(0x22).into_word(),
        ],
        data: Bytes::new(),
        block_number: 1_000 + n,
        tx_hash: B256::repeat_byte(0x77),
        log_index: n,
    }
}

#[tokio::test(start_paused = true)]
async fn a_hanging_chain_does_not_stop_the_others() {
    let source = Scripted::new(
        vec![chain(1, 5_000), chain(2, 5_000)],
        Script {
            hung: HashSet::from([1]),
            ..Script::default()
        },
    );
    let store = Shared::default();
    let cfg = config(vec![
        chain_config(1, 500, 1_000),
        chain_config(2, 500, 1_000),
    ]);
    let watcher = Watcher::new(&cfg, source, store.clone(), Quiet).unwrap();
    watcher
        .run(tokio::time::sleep(Duration::from_secs(60)))
        .await;

    assert_eq!(store.cursor(2).await.unwrap().unwrap().block_number, 4_997);
    assert!(store.cursor(1).await.unwrap().is_none());
}

#[tokio::test(start_paused = true)]
async fn a_failing_chain_is_retried_with_backoff() {
    let source = Scripted::new(
        vec![chain(1, 5_000), chain(2, 5_000)],
        Script {
            failing: HashMap::from([(1, SourceError::Transport)]),
            ..Script::default()
        },
    );
    let cfg = config(vec![
        chain_config(1, 500, 1_000),
        chain_config(2, 500, 1_000),
    ]);
    let watcher = Watcher::new(&cfg, source.clone(), Shared::default(), Quiet).unwrap();
    watcher
        .run(tokio::time::sleep(Duration::from_secs(120)))
        .await;

    // At the 4 second poll interval an unchecked loop would try 30 times.
    assert!(source.head_calls(1) <= 10, "{} tries", source.head_calls(1));
    assert!(source.head_calls(1) >= 3);
}

#[tokio::test(start_paused = true)]
async fn a_chain_that_is_behind_catches_up_without_waiting_for_the_poll() {
    let source = Scripted::new(vec![chain(1, 6_000)], Script::default());
    let store = Shared::default();
    let cfg = config(vec![chain_config(1, 500, 1_000)]);
    let watcher = Watcher::new(&cfg, source, store.clone(), Quiet).unwrap();
    // Five ticks of 1,000 blocks; waiting out a 4 second poll between them would need 16.
    watcher
        .run(tokio::time::sleep(Duration::from_secs(2)))
        .await;

    assert_eq!(store.cursor(1).await.unwrap().unwrap().block_number, 5_997);
}

#[tokio::test(start_paused = true)]
async fn a_tick_keeps_the_chunks_it_read_when_a_later_one_fails() {
    let source = Scripted::new(
        vec![chain(1, 2_000)],
        Script {
            logs_fail_from: Some(1_250),
            ..Script::default()
        },
    );
    let store = Shared::default();
    let cfg = config(vec![chain_config(1, 100, 10_000)]);
    let mut w = Watcher::new(&cfg, source, store.clone(), Quiet).unwrap();
    let report = w.tick(1, 1).await.unwrap();

    assert_eq!((report.from_block, report.to_block), (1_000, 1_199));
    assert_eq!(
        store.cursor(1).await.unwrap().unwrap().block_number,
        report.to_block
    );
    assert!(!report.caught_up);
}

#[tokio::test(start_paused = true)]
async fn a_timed_out_range_is_halved_not_repeated() {
    let source = Scripted::new(
        vec![chain(1, 2_000)],
        Script {
            span_limit: Some((50, SourceError::Timeout)),
            ..Script::default()
        },
    );
    let cfg = config(vec![chain_config(1, 400, 10_000)]);
    let mut w = Watcher::new(&cfg, source, Shared::default(), Quiet).unwrap();
    let report = w.tick(1, 1).await.unwrap();

    assert_eq!(report.to_block, 1_997);
    assert!(report.caught_up);
}

#[tokio::test(start_paused = true)]
async fn a_tick_stops_reading_when_its_time_is_up_and_says_it_is_behind() {
    let source = Scripted::new(
        vec![chain(1, 100_000)],
        Script {
            logs_latency: Duration::from_secs(10),
            ..Script::default()
        },
    );
    let cfg = config(vec![chain_config(1, 100, 50_000)]);
    let mut w = Watcher::new(&cfg, source, Shared::default(), Quiet)
        .unwrap()
        .with_tick_limits(Duration::from_secs(25), Duration::from_secs(600));
    let report = w.tick(1, 1).await.unwrap();

    assert!(report.to_block < 1_300, "read up to {}", report.to_block);
    assert!(report.to_block >= 1_099);
    assert!(!report.caught_up);
}

#[tokio::test(start_paused = true)]
async fn implementation_reads_are_limited_per_tick_not_per_chunk() {
    let mut c = chain(1, 3_000);
    c.logs = (0..400).map(upgraded).collect();
    let source = Scripted::new(vec![c], Script::default());
    let cfg = config(vec![chain_config(1, 50, 10_000)]);
    let mut w = Watcher::new(&cfg, source.clone(), Shared::default(), Quiet).unwrap();
    w.tick(1, 1).await.unwrap();

    assert!(source.storage_reads.load(Ordering::SeqCst) <= 64);
}

#[tokio::test(start_paused = true)]
async fn a_provider_that_times_out_on_reads_costs_one_try_per_chunk() {
    let mut c = chain(1, 3_000);
    c.logs = (0..40).map(upgraded).collect();
    let source = Scripted::new(
        vec![c],
        Script {
            storage_times_out: true,
            ..Script::default()
        },
    );
    let cfg = config(vec![chain_config(1, 100, 10_000)]);
    let mut w = Watcher::new(&cfg, source.clone(), Shared::default(), Quiet).unwrap();
    w.tick(1, 1).await.unwrap();

    assert_eq!(source.storage_reads.load(Ordering::SeqCst), 1);
}

#[tokio::test(start_paused = true)]
async fn flags_that_were_stored_wake_the_app_even_when_the_cursor_write_is_slow() {
    let mut c = chain(1, 1_100);
    c.logs = vec![upgraded(5)];
    let source = Scripted::new(vec![c], Script::default());
    let shared = Shared::default();
    let store = SlowCursor(shared.clone(), Duration::from_secs(500));
    let wake = Counting::default();
    let cfg = config(vec![chain_config(1, 500, 1_000)]);
    let watcher = Watcher::new(&cfg, source, store, wake.clone()).unwrap();
    watcher
        .run(tokio::time::sleep(Duration::from_secs(150)))
        .await;

    assert_eq!(shared.flags_since(0, 10).await.unwrap().len(), 1);
    assert_eq!(wake.0.load(Ordering::SeqCst), 1);
}

#[tokio::test(start_paused = true)]
async fn a_chain_whose_task_panics_is_watched_again() {
    let source = Scripted::new(
        vec![chain(1, 5_000)],
        Script {
            panics_once: HashSet::from([1]),
            ..Script::default()
        },
    );
    let store = Shared::default();
    let cfg = config(vec![chain_config(1, 500, 1_000)]);
    let watcher = Watcher::new(&cfg, source, store.clone(), Quiet).unwrap();
    watcher
        .run(tokio::time::sleep(Duration::from_secs(120)))
        .await;

    assert_eq!(store.cursor(1).await.unwrap().unwrap().block_number, 4_997);
}

/// Answers `logs` after a time that grows with the span, through the same retry wrapper the
/// real provider uses, so a span that is too slow costs what it costs in production.
#[derive(Clone)]
struct SlowByWidth {
    inner: Arc<FixtureSource>,
    per_block: Duration,
    policy: RetryPolicy,
    log_calls: Arc<AtomicUsize>,
}

impl ChainSource for SlowByWidth {
    async fn chain_head(&self, c: ChainId) -> Result<u64, SourceError> {
        self.inner.chain_head(c).await
    }
    async fn block_hash(&self, c: ChainId, n: u64) -> Result<Option<B256>, SourceError> {
        self.inner.block_hash(c, n).await
    }
    async fn logs(&self, c: ChainId, q: &LogQuery) -> Result<Vec<RawLog>, SourceError> {
        let latency = self
            .per_block
            .saturating_mul(u32::try_from(q.span()).unwrap_or(u32::MAX));
        with_range_retry(self.policy, || async {
            self.log_calls.fetch_add(1, Ordering::SeqCst);
            tokio::time::sleep(latency).await;
            self.inner.logs(c, q).await
        })
        .await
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

#[tokio::test(start_paused = true)]
async fn a_chain_with_slow_logs_moves_forward_every_tick() {
    // About 92 ms a block: 200 blocks take 18 s, past the 15 s call timeout.
    let source = SlowByWidth {
        inner: Arc::new(FixtureSource::new(vec![chain(1, 100_000)])),
        per_block: Duration::from_millis(92),
        policy: RetryPolicy::default(),
        log_calls: Arc::default(),
    };
    let store = Shared::default();
    let cfg = config(vec![chain_config(1, 200, 2_000)]);
    let mut w = Watcher::new(&cfg, source.clone(), store.clone(), Quiet).unwrap();

    let mut last = 0;
    for tick in 0..5 {
        let started = tokio::time::Instant::now();
        let report = w.tick(1, 1).await;
        let took = started.elapsed();
        assert!(report.is_ok(), "tick {tick} failed after {took:?}");
        let cursor = store.cursor(1).await.unwrap().unwrap().block_number;
        // A span that is too slow costs one call timeout, not three, so no tick is lost to it.
        // The first tick also reads back over the burst window.
        let limit = Duration::from_secs(if tick == 0 { 60 } else { 40 });
        assert!(took < limit, "tick {tick} took {took:?}");
        assert!(
            tick == 0 || cursor - last >= 100,
            "tick {tick} moved {} blocks",
            cursor - last
        );
        assert!(cursor > last, "tick {tick} did not move the cursor");
        last = cursor;
    }
}

#[tokio::test(start_paused = true)]
async fn a_tick_that_hits_its_deadline_keeps_the_chunks_it_read() {
    let source = Scripted::new(
        vec![chain(1, 100_000)],
        Script {
            logs_latency: Duration::from_secs(10),
            ..Script::default()
        },
    );
    let store = Shared::default();
    let cfg = config(vec![chain_config(1, 100, 50_000)]);
    // The budget never runs out, so only the deadline can stop the tick.
    let mut w = Watcher::new(&cfg, source, store.clone(), Quiet)
        .unwrap()
        .with_tick_limits(Duration::from_secs(3_600), Duration::from_secs(65));
    let report = w.tick(1, 1).await.unwrap();

    assert!(report.to_block >= 1_099, "read up to {}", report.to_block);
    assert!(!report.caught_up);
    assert_eq!(
        store.cursor(1).await.unwrap().unwrap().block_number,
        report.to_block
    );
}

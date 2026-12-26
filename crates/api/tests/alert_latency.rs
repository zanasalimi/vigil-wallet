//! How long an alert takes from the moment a contract is flagged to the moment the push
//! service is handed the wake, with the production watcher configuration and a replayed
//! chain. Time is virtual, so the numbers come from the configured intervals and not from
//! the machine: the poll interval, the confirmation depth and the batch pacing of the wake.
//! Run `just bench-alerts` to see them; the assertions hold the 60 second target.
//!
//! Two things lie outside what a test can measure and are reported as such: how long the
//! chain takes to mine the block and show it to a node, and how long the push service takes
//! to reach the phone after it has accepted the message.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers in an integration test; a failure should abort the test"
)]

use std::io::Write;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use alloy_primitives::{Address, B256, Bytes};
use alloy_sol_types::SolEvent;
use tokio::sync::Notify;
use tokio::time::{Instant, sleep};
use vigil_api::push_wake::{Delivery, GatewayError, Message, PushGateway, PushTargets, PushWake};
use vigil_api::store::{PushPlatform, PushProvider, PushToken, StoreError};
use vigil_watcher::Watcher;
use vigil_watcher::config::WatcherConfig;
use vigil_watcher::error::SourceError;
use vigil_watcher::events::Upgraded;
use vigil_watcher::fixture::{FixtureChain, FixtureSource};
use vigil_watcher::source::{ChainSource, LogQuery, TxInfo};
use vigil_watcher::store::MemoryStore;
use vigil_watcher::types::{ChainId, RawLog};

const PRODUCTION_CONFIG: &[u8] = include_bytes!("../../watcher/config/watcher.json");
/// Base Sepolia: the two second chain the app is tested on.
const CHAIN: ChainId = 84_532;
const START_HEAD: u64 = 1_000;
const TARGET: Duration = Duration::from_secs(60);
/// Devices registered on a busy testnet install, and on a much larger one.
const DEVICES: [usize; 3] = [100, 1_000, 10_000];

/// The watcher owns its source, so the test keeps a second handle to move the chain.
#[derive(Clone)]
struct SharedChain(Arc<FixtureSource>);

impl ChainSource for SharedChain {
    fn chain_head(
        &self,
        chain_id: ChainId,
    ) -> impl Future<Output = Result<u64, SourceError>> + Send {
        self.0.chain_head(chain_id)
    }

    fn block_hash(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> impl Future<Output = Result<Option<B256>, SourceError>> + Send {
        self.0.block_hash(chain_id, number)
    }

    fn logs(
        &self,
        chain_id: ChainId,
        query: &LogQuery,
    ) -> impl Future<Output = Result<Vec<RawLog>, SourceError>> + Send {
        self.0.logs(chain_id, query)
    }

    fn call(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
    ) -> impl Future<Output = Result<Bytes, SourceError>> + Send {
        self.0.call(chain_id, to, data)
    }

    fn call_at(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> impl Future<Output = Result<Bytes, SourceError>> + Send {
        self.0.call_at(chain_id, to, data, block)
    }

    fn storage_at(
        &self,
        chain_id: ChainId,
        address: Address,
        slot: B256,
        block: u64,
    ) -> impl Future<Output = Result<B256, SourceError>> + Send {
        self.0.storage_at(chain_id, address, slot, block)
    }

    fn block_timestamp(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> impl Future<Output = Result<Option<u64>, SourceError>> + Send {
        self.0.block_timestamp(chain_id, number)
    }

    fn transaction(
        &self,
        chain_id: ChainId,
        hash: B256,
    ) -> impl Future<Output = Result<Option<TxInfo>, SourceError>> + Send {
        self.0.transaction(chain_id, hash)
    }
}

#[derive(Default)]
struct Devices(Vec<PushToken>);

impl Devices {
    fn new(count: usize) -> Self {
        Self(
            (0..count)
                .map(|i| PushToken {
                    provider: PushProvider::Expo,
                    token: format!("device-{i:06}"),
                    platform: Some(PushPlatform::Android),
                })
                .collect(),
        )
    }
}

impl PushTargets for Devices {
    async fn page(
        &self,
        after: Option<&PushToken>,
        limit: usize,
    ) -> Result<Vec<PushToken>, StoreError> {
        Ok(self
            .0
            .iter()
            .filter(|t| after.is_none_or(|a| t.token > a.token))
            .take(limit)
            .cloned()
            .collect())
    }

    async fn remove(&self, _: &PushToken) -> Result<(), StoreError> {
        Ok(())
    }
}

/// Stands in for the push service and notes when each batch was handed over.
#[derive(Clone, Default)]
struct Gateway {
    sent: Arc<Mutex<Vec<Instant>>>,
    first: Arc<Notify>,
}

impl Gateway {
    fn times(&self) -> Vec<Instant> {
        self.sent
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

impl PushGateway for Gateway {
    async fn send(&self, batch: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
        self.sent
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(Instant::now());
        self.first.notify_one();
        Ok(vec![Delivery::Accepted; batch.len()])
    }
}

fn config(hacked_list: Option<&std::path::Path>) -> WatcherConfig {
    let mut config = WatcherConfig::from_json(PRODUCTION_CONFIG).unwrap();
    config.chains.retain(|chain| chain.chain_id == CHAIN);
    for chain in &mut config.chains {
        chain.start_block = Some(START_HEAD);
    }
    config.hacked_list_path = hacked_list.map(std::path::Path::to_path_buf);
    config
}

fn chain() -> SharedChain {
    SharedChain(Arc::new(FixtureSource::new(vec![FixtureChain {
        chain_id: CHAIN,
        head: START_HEAD,
        max_log_range: 2_000,
        ..FixtureChain::default()
    }])))
}

/// What the watcher has to wait for however fast it is: the hack's block, then enough blocks
/// on top of it.
struct Latency {
    /// From the hack's block being mined to the first batch reaching the push service.
    first: Duration,
    /// From the same moment to the last batch.
    last: Duration,
}

/// Mines the hack `offset` after the watcher started polling, so the runs cover every
/// alignment of the block clock with the poll clock, and waits for the wake.
async fn on_chain_hack(devices: usize, offset: Duration, config: &WatcherConfig) -> Latency {
    let source = chain();
    let gateway = Gateway::default();
    let watcher = Watcher::new(
        config,
        source.clone(),
        MemoryStore::new(),
        PushWake::new(gateway.clone(), Devices::new(devices)),
    )
    .unwrap();
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let task = tokio::spawn(watcher.run(async {
        let _ = stopped.await;
    }));

    let block_time = Duration::from_secs(config.chains[0].block_time_secs);
    sleep(offset).await;
    let hack_block = START_HEAD + 1;
    source.0.push_log(
        CHAIN,
        RawLog {
            address: Address::repeat_byte(0xc1),
            topics: vec![
                Upgraded::SIGNATURE_HASH,
                Address::repeat_byte(0x22).into_word(),
            ],
            data: Bytes::new(),
            block_number: hack_block,
            tx_hash: B256::repeat_byte(0x77),
            log_index: 0,
        },
    );
    let mined = Instant::now();
    // The block exists now; the chain keeps producing blocks on top of it.
    let blocks = tokio::spawn({
        let source = source.clone();
        async move {
            let mut head = START_HEAD;
            loop {
                head += 1;
                source.0.set_head(CHAIN, head);
                sleep(block_time).await;
            }
        }
    });
    gateway.first.notified().await;
    let first = Instant::now() - mined;
    // Every batch is paced, so wait until the count stops growing for longer than a pace.
    let mut seen = 0;
    loop {
        sleep(Duration::from_secs(1)).await;
        let now = gateway.times().len();
        if now == seen {
            break;
        }
        seen = now;
    }
    let last = *gateway.times().last().unwrap() - mined;
    blocks.abort();
    let _ = stop.send(());
    task.await.unwrap();
    Latency { first, last }
}

/// A flag added to the hacked-contracts list reaches the push service on the next poll.
async fn listed_hack(devices: usize, offset: Duration, config: &WatcherConfig) -> Latency {
    let path = config.hacked_list_path.clone().unwrap();
    std::fs::write(&path, r#"{"version":1,"entries":[]}"#).unwrap();
    let source = chain();
    let gateway = Gateway::default();
    let watcher = Watcher::new(
        config,
        source.clone(),
        MemoryStore::new(),
        PushWake::new(gateway.clone(), Devices::new(devices)),
    )
    .unwrap();
    let (stop, stopped) = tokio::sync::oneshot::channel::<()>();
    let task = tokio::spawn(watcher.run(async {
        let _ = stopped.await;
    }));
    sleep(offset).await;
    std::fs::write(
        &path,
        format!(
            r#"{{"version":1,"entries":[{{"id":"incident-1","chain_id":"{CHAIN}","address":"0x52908400098527886E0F7030069857D2E4169EE7","reason":"Approval drainer","reference":"https://example.org/incidents/1"}}]}}"#
        ),
    )
    .unwrap();
    let listed = Instant::now();
    gateway.first.notified().await;
    let first = Instant::now() - listed;
    let mut seen = 0;
    loop {
        sleep(Duration::from_secs(1)).await;
        let now = gateway.times().len();
        if now == seen {
            break;
        }
        seen = now;
    }
    let last = *gateway.times().last().unwrap() - listed;
    let _ = stop.send(());
    task.await.unwrap();
    Latency { first, last }
}

fn offsets(poll: Duration) -> Vec<Duration> {
    let step = poll / 10;
    (0..10).map(|i| step * i).collect()
}

fn summary(runs: &[Latency]) -> (Duration, Duration, Duration, Duration) {
    let firsts = runs.iter().map(|r| r.first);
    let lasts = runs.iter().map(|r| r.last);
    (
        firsts.clone().min().unwrap(),
        firsts.max().unwrap(),
        lasts.clone().min().unwrap(),
        lasts.max().unwrap(),
    )
}

#[tokio::test(start_paused = true)]
async fn an_on_chain_hack_reaches_the_push_service_inside_the_target() {
    let config = config(None);
    let chain = &config.chains[0];
    let block_time = Duration::from_secs(chain.block_time_secs);
    let mut out = std::io::stdout().lock();
    writeln!(
        out,
        "on-chain event, chain {CHAIN}: {} confirmations x {} s blocks, poll {} s",
        chain.confirmations, chain.block_time_secs, config.poll_interval_secs
    )
    .unwrap();
    for devices in DEVICES {
        let mut runs = Vec::new();
        for offset in offsets(config.poll_interval()) {
            runs.push(on_chain_hack(devices, offset, &config).await);
        }
        let (first_min, first_max, last_min, last_max) = summary(&runs);
        writeln!(
            out,
            "  {devices:>6} devices: first push {:>6} ms .. {:>6} ms, last push {:>6} ms .. {:>6} ms",
            first_min.as_millis(),
            first_max.as_millis(),
            last_min.as_millis(),
            last_max.as_millis()
        )
        .unwrap();
        // Waiting for the confirmations is unavoidable; the poll adds at most one interval.
        let floor = block_time * u32::try_from(chain.confirmations).unwrap();
        assert!(first_min >= floor, "an alert cannot beat the confirmations");
        assert!(
            first_max <= floor + config.poll_interval() + block_time,
            "polling added more than one interval"
        );
        if devices <= 1_000 {
            assert!(last_max <= TARGET, "{devices} devices took {last_max:?}");
        }
    }
}

#[tokio::test(start_paused = true)]
async fn a_listed_contract_reaches_the_push_service_within_one_poll() {
    let list = std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("alert-latency-hacked.json");
    let config = config(Some(&list));
    let mut out = std::io::stdout().lock();
    writeln!(
        out,
        "hacked-contracts list, poll {} s",
        config.poll_interval_secs
    )
    .unwrap();
    for devices in DEVICES {
        let mut runs = Vec::new();
        for offset in offsets(config.poll_interval()) {
            runs.push(listed_hack(devices, offset, &config).await);
        }
        let (first_min, first_max, last_min, last_max) = summary(&runs);
        writeln!(
            out,
            "  {devices:>6} devices: first push {:>6} ms .. {:>6} ms, last push {:>6} ms .. {:>6} ms",
            first_min.as_millis(),
            first_max.as_millis(),
            last_min.as_millis(),
            last_max.as_millis()
        )
        .unwrap();
        assert!(first_max <= config.poll_interval(), "more than one poll");
        if devices <= 1_000 {
            assert!(last_max <= TARGET, "{devices} devices took {last_max:?}");
        }
    }
}

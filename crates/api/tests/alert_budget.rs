//! From an attack block to the push trigger inside the server's share of the 60 s budget.
//!
//! Time is simulated: the chain's head follows a clock the test advances one second at a time,
//! and the watcher is polled when its interval says so. Nothing sleeps and no network is used.
#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "a test; any setup failure should abort it"
)]

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use alloy_primitives::{Address, B256, Bytes};
use alloy_sol_types::SolEvent;
use vigil_api::push_wake::{Delivery, GatewayError, Message, PushGateway, PushTargets, PushWake};
use vigil_api::store::{PushPlatform, PushProvider, PushToken, StoreError};
use vigil_watcher::Watcher;
use vigil_watcher::config::WatcherConfig;
use vigil_watcher::events::Upgraded;
use vigil_watcher::fixture::{FixtureChain, FixtureSource};
use vigil_watcher::store::MemoryStore;
use vigil_watcher::types::RawLog;

const CONFIG: &[u8] = include_bytes!("../../watcher/config/watcher.json");
const BASE_SEPOLIA: u64 = 84_532;
/// The device needs about this long to fetch the feed, verify it and show the notification:
/// delivery 5 s, handler 5 s, local notification 1 s, with room to spare.
const CLIENT_ALLOWANCE_SECS: u64 = 30;
const BUDGET_SECS: u64 = 60;
const FIRST_BLOCK: u64 = 1_000;
const PROXY: Address = Address::repeat_byte(0xc1);

type SimClock = Arc<AtomicU64>;

#[derive(Clone)]
struct Recorder {
    clock: SimClock,
    sent_at: Arc<Mutex<Vec<u64>>>,
}

impl PushGateway for Recorder {
    async fn send(&self, batch: &[Message]) -> Result<Vec<Delivery>, GatewayError> {
        self.sent_at
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .push(self.clock.load(Ordering::SeqCst));
        Ok(vec![Delivery::Accepted; batch.len()])
    }
}

struct OneDevice;

impl PushTargets for OneDevice {
    async fn page(
        &self,
        after: Option<&PushToken>,
        _limit: usize,
    ) -> Result<Vec<PushToken>, StoreError> {
        Ok(if after.is_none() {
            vec![PushToken {
                provider: PushProvider::Expo,
                token: "ExponentPushToken[budget]".to_owned(),
                platform: Some(PushPlatform::Android),
            }]
        } else {
            Vec::new()
        })
    }

    async fn remove(&self, _: &PushToken) -> Result<(), StoreError> {
        Ok(())
    }
}

fn config(chain_id: u64) -> WatcherConfig {
    let mut config = WatcherConfig::from_json(CONFIG).unwrap();
    config.chains.retain(|chain| chain.chain_id == chain_id);
    for chain in &mut config.chains {
        chain.start_block = Some(FIRST_BLOCK);
    }
    config.hacked_list_path = None;
    config
}

/// Seconds from the block that carries an upgrade to the push trigger, polling the way
/// `Watcher::run` does. `earlier_wake` is when a previous wake went out, which holds this one
/// back until the wake interval has passed.
async fn seconds_to_push(
    chain_id: u64,
    attack_block: u64,
    earlier_wake: Option<u64>,
) -> Option<u64> {
    let config = config(chain_id);
    let chain = &config.chains[0];
    let block_time = chain.block_time_secs;
    let source = FixtureSource::new(vec![FixtureChain {
        chain_id,
        head: FIRST_BLOCK,
        max_log_range: 2_000,
        ..FixtureChain::default()
    }]);
    source.push_log(
        chain_id,
        RawLog {
            address: PROXY,
            topics: vec![
                Upgraded::SIGNATURE_HASH,
                Address::repeat_byte(0x22).into_word(),
            ],
            data: Bytes::new(),
            block_number: attack_block,
            tx_hash: B256::repeat_byte(0x77),
            log_index: 0,
        },
    );

    let clock: SimClock = Arc::new(AtomicU64::new(0));
    let recorder = Recorder {
        clock: Arc::clone(&clock),
        sent_at: Arc::default(),
    };
    let wake = PushWake::new(recorder.clone(), OneDevice);
    let mut watcher = Watcher::new(&config, source, MemoryStore::new(), wake).unwrap();

    let epoch = Instant::now();
    let unix_start = 1_800_000_000;
    let attack_time = (attack_block - FIRST_BLOCK) * block_time;
    let poll = config.poll_interval_secs;

    if let Some(at) = earlier_wake {
        // A wake that already went out, as the coalescer would have recorded it.
        watcher.source().set_head(chain_id, FIRST_BLOCK);
        watcher.deliver_wake(epoch + Duration::from_secs(at)).await;
    }
    for second in 0..=300 {
        clock.store(second, Ordering::SeqCst);
        watcher
            .source()
            .set_head(chain_id, FIRST_BLOCK + second / block_time);
        if second % poll == 0 {
            watcher.tick(chain_id, unix_start + second).await.unwrap();
            watcher
                .deliver_wake(epoch + Duration::from_secs(second))
                .await;
        }
        let sent = recorder.sent_at.lock().unwrap().clone();
        if let Some(&at) = sent.iter().find(|&&at| at >= attack_time) {
            return Some(at - attack_time);
        }
    }
    None
}

#[tokio::test]
async fn a_fast_chain_triggers_the_push_inside_the_servers_share_of_the_budget() {
    let server_share = BUDGET_SECS - CLIENT_ALLOWANCE_SECS;
    let latency = seconds_to_push(BASE_SEPOLIA, FIRST_BLOCK + 20, None)
        .await
        .unwrap();
    assert!(latency <= server_share, "{latency} s of {server_share} s");
}

#[tokio::test]
async fn a_wake_sent_just_before_delays_the_next_by_at_most_one_wake_interval() {
    let config = config(BASE_SEPOLIA);
    let server_share = BUDGET_SECS - CLIENT_ALLOWANCE_SECS;
    // Block 1,020 exists at t = 40; the previous wake went out at t = 39.
    let latency = seconds_to_push(BASE_SEPOLIA, FIRST_BLOCK + 20, Some(39))
        .await
        .unwrap();
    assert!(latency <= server_share, "{latency} s of {server_share} s");
    assert!(latency >= 1, "a held-back wake is not instant");
    assert!(
        latency
            <= config.chains[0].confirmations * config.chains[0].block_time_secs
                + config.poll_interval_secs
                + config.wake_interval_secs
    );
}

#[test]
fn every_fast_chain_in_the_committed_config_fits_the_budget_by_construction() {
    let config = WatcherConfig::from_json(CONFIG).unwrap();
    let server_share = BUDGET_SECS - CLIENT_ALLOWANCE_SECS;
    let fast: Vec<_> = config
        .chains
        .iter()
        .filter(|chain| chain.block_time_secs <= 2)
        .collect();
    assert!(!fast.is_empty());
    for chain in fast {
        // Block time to produce it, the confirmations to read it, one poll to notice it, and
        // the wake interval a previous wake may still be holding the next one back.
        let worst = chain.block_time_secs
            + chain.confirmations * chain.block_time_secs
            + config.poll_interval_secs
            + config.wake_interval_secs;
        assert!(
            worst <= server_share,
            "chain {} needs {worst} s of {server_share} s",
            chain.chain_id
        );
    }
}

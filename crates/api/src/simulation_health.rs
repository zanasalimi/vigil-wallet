//! Whether the simulator and its node answer, per chain, for the signed flag feed.
//!
//! Every minute the API simulates a fixed call on the latest block of each chain it serves and
//! keeps the outcome in memory. The feed reports a chain as live only when its last probe
//! succeeded within the last two minutes. This says nothing about risk lookups, and signing
//! never reads it; it lets the app tell the user that protection is limited when the server
//! could not have simulated their transaction.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use alloy_primitives::{Address, B256, Bytes, U256, address};
use tokio::task::JoinSet;
use tokio::time::Instant;
use vigil_simulator::{AccountState, BlockContext, Config, StateError, StateSource, Transaction};

use crate::Clock;
use crate::chain::{Chain, SUPPORTED_CHAINS, head_is_fresh};

pub const PROBE_INTERVAL: Duration = Duration::from_secs(60);
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(10);
/// Two intervals, so one probe that runs a little late does not flip a healthy chain.
pub const FRESH_FOR: Duration = Duration::from_secs(120);

/// A burn address nobody holds a key for; calling itself with nothing attached touches no
/// contract and needs no funds once the fee is zero.
const PROBE_ACCOUNT: Address = address!("000000000000000000000000000000000000dEaD");
const PROBE_GAS: u64 = 21_000;

/// Why a probe did not count as a success. Only these names are logged.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum ProbeFailure {
    #[error("the node did not answer")]
    Unavailable,
    #[error("the node served an old head")]
    StaleHead,
    #[error("the simulator returned an error")]
    Simulation,
    #[error("the probe ran out of time")]
    TimedOut,
}

impl ProbeFailure {
    const fn kind(self) -> &'static str {
        match self {
            Self::Unavailable => "unavailable",
            Self::StaleHead => "stale_head",
            Self::Simulation => "simulation",
            Self::TimedOut => "timed_out",
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct Outcome {
    at: Instant,
    ok: bool,
}

/// The last probe outcome per chain. Cheap to clone; every clone shares the same record.
#[derive(Debug, Clone, Default)]
pub struct SimulationHealth(Arc<Mutex<HashMap<u64, Outcome>>>);

impl SimulationHealth {
    /// Returns whether the chain was live before this outcome, so a change can be logged once.
    fn record(&self, chain_id: u64, ok: bool) -> bool {
        let mut outcomes = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let was_ok = outcomes.get(&chain_id).is_some_and(|outcome| outcome.ok);
        outcomes.insert(
            chain_id,
            Outcome {
                at: Instant::now(),
                ok,
            },
        );
        was_ok
    }

    /// Every served chain, in the order of the supported list, with whether its last probe
    /// succeeded less than [`FRESH_FOR`] ago. A chain never probed is not live.
    #[must_use]
    pub fn entries(&self) -> Vec<(u64, bool)> {
        let outcomes = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        let now = Instant::now();
        SUPPORTED_CHAINS
            .iter()
            .map(|chain_id| {
                let live = outcomes.get(chain_id).is_some_and(|outcome| {
                    outcome.ok && now.saturating_duration_since(outcome.at) < FRESH_FOR
                });
                (*chain_id, live)
            })
            .collect()
    }
}

/// The pinned state with a zero base fee, so the probe call is valid whatever the burn
/// address holds; nothing else about the block changes.
struct FreeBlock<'a>(&'a dyn StateSource);

impl StateSource for FreeBlock<'_> {
    fn chain_id(&self) -> u64 {
        self.0.chain_id()
    }
    fn block(&self) -> BlockContext {
        BlockContext {
            basefee: 0,
            ..self.0.block()
        }
    }
    fn account(&self, address: Address) -> Result<Option<AccountState>, StateError> {
        self.0.account(address)
    }
    fn storage(&self, address: Address, slot: U256) -> Result<U256, StateError> {
        self.0.storage(address, slot)
    }
    fn block_hash(&self, number: u64) -> Result<B256, StateError> {
        self.0.block_hash(number)
    }
}

async fn probe_once(chain: &dyn Chain, chain_id: u64, now: u64) -> Result<(), ProbeFailure> {
    let pinned = chain
        .pin(chain_id)
        .await
        .map_err(|_| ProbeFailure::Unavailable)?;
    // The simulate endpoint refuses a node that has fallen behind, so the probe does too.
    if !head_is_fresh(chain_id, pinned.block().timestamp, now) {
        return Err(ProbeFailure::StaleHead);
    }
    let transaction = Transaction {
        from: PROBE_ACCOUNT,
        to: Some(PROBE_ACCOUNT),
        value: U256::ZERO,
        data: Bytes::new(),
        gas_limit: PROBE_GAS,
        chain_id,
        max_fee_per_gas: 0,
        max_priority_fee_per_gas: Some(0),
        access_list: Vec::new(),
    };
    // The simulator is synchronous and its state reads block.
    tokio::task::spawn_blocking(move || {
        vigil_simulator::simulate(&FreeBlock(&*pinned), &transaction, &Config::default())
            .map(|_| ())
            .map_err(|_| ProbeFailure::Simulation)
    })
    .await
    .map_err(|_| ProbeFailure::Simulation)?
}

/// One probe of `chain_id`, bounded by [`PROBE_TIMEOUT`].
///
/// # Errors
///
/// The reason the probe did not succeed.
pub async fn probe(chain: &dyn Chain, chain_id: u64, now: u64) -> Result<(), ProbeFailure> {
    tokio::time::timeout(PROBE_TIMEOUT, probe_once(chain, chain_id, now))
        .await
        .map_err(|_| ProbeFailure::TimedOut)?
}

/// Probes every served chain at once and records the outcomes.
pub async fn probe_all(chain: &Arc<dyn Chain>, clock: &Clock, health: &SimulationHealth) {
    let now = clock();
    let mut probes = JoinSet::new();
    for chain_id in SUPPORTED_CHAINS {
        let chain = Arc::clone(chain);
        probes.spawn(async move { (chain_id, probe(chain.as_ref(), chain_id, now).await) });
    }
    while let Some(joined) = probes.join_next().await {
        let Ok((chain_id, outcome)) = joined else {
            continue;
        };
        let was_ok = health.record(chain_id, outcome.is_ok());
        match outcome {
            Err(failure) if was_ok => tracing::warn!(
                event = "simulation_probe_failed",
                chain_id,
                outcome = failure.kind(),
                "the simulator stopped answering"
            ),
            Ok(()) if !was_ok => tracing::info!(
                event = "simulation_probe_recovered",
                chain_id,
                "the simulator answers"
            ),
            _ => {}
        }
    }
}

/// Runs [`probe_all`] every [`PROBE_INTERVAL`], starting at once.
pub async fn probe_forever(chain: Arc<dyn Chain>, clock: Clock, health: SimulationHealth) {
    let mut ticker = tokio::time::interval(PROBE_INTERVAL);
    loop {
        ticker.tick().await;
        probe_all(&chain, &clock, &health).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chain::{BoxFuture, ChainError, ChainLog, LogFilter, NoChain, PinnedState};

    const CHAIN: u64 = 84_532;
    const NOW: u64 = 1_800_000_000;

    struct Empty {
        timestamp: u64,
    }

    impl StateSource for Empty {
        fn chain_id(&self) -> u64 {
            CHAIN
        }
        fn block(&self) -> BlockContext {
            BlockContext {
                number: 100,
                timestamp: self.timestamp,
                basefee: 1_000_000_000,
                coinbase: Address::ZERO,
                prevrandao: B256::ZERO,
                gas_limit: 30_000_000,
                excess_blob_gas: 0,
                blob_gasprice: 1,
            }
        }
        fn account(&self, _: Address) -> Result<Option<AccountState>, StateError> {
            Ok(None)
        }
        fn storage(&self, _: Address, _: U256) -> Result<U256, StateError> {
            Ok(U256::ZERO)
        }
        fn block_hash(&self, _: u64) -> Result<B256, StateError> {
            Ok(B256::ZERO)
        }
    }

    enum Pin {
        Head(u64),
        Never,
    }

    /// A chain whose only working read is `pin`; everything else behaves as no provider.
    struct Stub(Pin);

    impl Chain for Stub {
        fn head(&self, id: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
            NoChain.head(id)
        }
        fn logs(&self, id: u64, f: LogFilter) -> BoxFuture<'_, Result<Vec<ChainLog>, ChainError>> {
            NoChain.logs(id, f)
        }
        fn call(
            &self,
            id: u64,
            to: Address,
            data: Bytes,
            block: u64,
        ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
            NoChain.call(id, to, data, block)
        }
        fn code(
            &self,
            id: u64,
            at: Address,
            block: u64,
        ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
            NoChain.code(id, at, block)
        }
        fn storage(
            &self,
            id: u64,
            at: Address,
            slot: B256,
            block: u64,
        ) -> BoxFuture<'_, Result<B256, ChainError>> {
            NoChain.storage(id, at, slot, block)
        }
        fn block_time(&self, id: u64, block: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
            NoChain.block_time(id, block)
        }
        fn transaction_sender(
            &self,
            id: u64,
            hash: B256,
        ) -> BoxFuture<'_, Result<Option<Address>, ChainError>> {
            NoChain.transaction_sender(id, hash)
        }
        fn pin(&self, id: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
            match self.0 {
                Pin::Head(timestamp) if id == CHAIN => {
                    Box::pin(async move { Ok(Box::new(Empty { timestamp }) as PinnedState) })
                }
                Pin::Head(_) => NoChain.pin(id),
                Pin::Never => Box::pin(std::future::pending()),
            }
        }
    }

    fn live(health: &SimulationHealth, chain_id: u64) -> bool {
        health
            .entries()
            .into_iter()
            .any(|(id, ok)| id == chain_id && ok)
    }

    #[tokio::test(start_paused = true)]
    async fn a_fresh_success_is_live() {
        let health = SimulationHealth::default();
        health.record(CHAIN, true);
        tokio::time::advance(FRESH_FOR - Duration::from_secs(1)).await;
        assert!(live(&health, CHAIN));
    }

    #[tokio::test(start_paused = true)]
    async fn a_success_two_minutes_old_is_not_live() {
        let health = SimulationHealth::default();
        health.record(CHAIN, true);
        tokio::time::advance(FRESH_FOR).await;
        assert!(!live(&health, CHAIN));
    }

    #[tokio::test(start_paused = true)]
    async fn a_failure_after_a_success_is_not_live() {
        let health = SimulationHealth::default();
        health.record(CHAIN, true);
        assert!(health.record(CHAIN, false));
        assert!(!live(&health, CHAIN));
    }

    #[tokio::test(start_paused = true)]
    async fn every_served_chain_is_listed_and_none_is_live_before_a_probe() {
        let entries = SimulationHealth::default().entries();
        let ids: Vec<u64> = entries.iter().map(|(id, _)| *id).collect();
        assert_eq!(ids, SUPPORTED_CHAINS.to_vec());
        assert!(entries.iter().all(|(_, ok)| !ok));
    }

    #[tokio::test(start_paused = true)]
    async fn the_probe_simulates_on_a_fresh_head() {
        assert_eq!(probe(&Stub(Pin::Head(NOW)), CHAIN, NOW).await, Ok(()));
    }

    #[tokio::test(start_paused = true)]
    async fn a_node_serving_an_old_head_fails_the_probe() {
        assert_eq!(
            probe(&Stub(Pin::Head(NOW - 3_600)), CHAIN, NOW).await,
            Err(ProbeFailure::StaleHead)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_chain_without_a_provider_is_not_live() {
        assert_eq!(
            probe(&NoChain, CHAIN, NOW).await,
            Err(ProbeFailure::Unavailable)
        );
        let chain: Arc<dyn Chain> = Arc::new(NoChain);
        let clock: Clock = Arc::new(|| NOW);
        let health = SimulationHealth::default();
        probe_all(&chain, &clock, &health).await;
        assert!(health.entries().iter().all(|(_, ok)| !ok));
    }

    #[tokio::test(start_paused = true)]
    async fn a_node_that_never_answers_times_out() {
        let started = Instant::now();
        assert_eq!(
            probe(&Stub(Pin::Never), CHAIN, NOW).await,
            Err(ProbeFailure::TimedOut)
        );
        assert_eq!(started.elapsed(), PROBE_TIMEOUT);
    }

    #[tokio::test(start_paused = true)]
    async fn probing_all_chains_marks_only_the_ones_that_answer() {
        let chain: Arc<dyn Chain> = Arc::new(Stub(Pin::Head(NOW)));
        let clock: Clock = Arc::new(|| NOW);
        let health = SimulationHealth::default();
        probe_all(&chain, &clock, &health).await;
        for (id, ok) in health.entries() {
            assert_eq!(ok, id == CHAIN, "chain {id}");
        }
    }
}

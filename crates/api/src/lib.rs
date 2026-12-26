//! Vigil's HTTP API: an anonymous, stateless-per-user service in front of Postgres and Redis.

#![forbid(unsafe_code)]

mod approvals;
mod busy;
pub mod chain;
mod concurrent;
pub mod config;
pub mod db;
pub mod error;
mod flags;
mod health;
mod http;
pub mod indexer;
pub mod lookup;
pub mod nonce;
mod phishing;
pub mod phishing_import;
pub mod phishing_metamask;
pub mod prices;
pub mod probe;
mod protect;
mod push;
pub mod push_wake;
mod rate_limit;
pub mod redis_store;
mod request;
mod respond;
mod retry;
mod risk;
pub mod server;
pub mod signing;
mod simulate;
pub mod simulation_health;
pub mod store;
pub mod telemetry;
mod time;
mod vault_queue;
pub mod vault_sweep;
mod vaults;
mod well_known;

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use redis::aio::ConnectionManager;
use sqlx::PgPool;

pub use http::{HEALTH_LIMIT, MAX_BODY_BYTES, router};
pub use protect::{CLOCK_WINDOW_SECS, RequestHash};
pub use rate_limit::Limit;
pub use vaults::verify_vault;

/// Seconds since the Unix epoch. A function so tests can move time.
pub type Clock = Arc<dyn Fn() -> u64 + Send + Sync>;

#[must_use]
pub fn system_clock() -> Clock {
    Arc::new(|| {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |elapsed| elapsed.as_secs())
    })
}

/// What the routes need besides the database and Redis.
pub struct Services {
    /// The public origin every request hash covers.
    pub origin: String,
    /// Leading zero bits of proof of work every protected request must carry.
    pub pow_difficulty: u8,
    pub signer: signing::Signer,
    pub chain: Arc<dyn chain::Chain>,
    pub prices: prices::Prices,
    pub clock: Clock,
    pub nonce_epoch: nonce::NonceEpoch,
    pub lookup: lookup::Lookup,
    pub scan: ScanSettings,
    /// Where an owner's approval history is read from before the RPC scan takes over for the
    /// recent blocks; `None` scans every block through the RPC.
    pub indexer: Option<Arc<dyn indexer::LogIndexer>>,
}

/// How `POST /v1/approvals` reads logs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScanSettings {
    /// Blocks per `eth_getLogs` request, sized for what a free RPC plan answers.
    pub chunk_blocks: u64,
    /// How long one answer may keep scanning before it hands back what it has.
    pub budget: std::time::Duration,
}

impl Default for ScanSettings {
    fn default() -> Self {
        Self {
            chunk_blocks: config::DEFAULT_LOG_CHUNK_BLOCKS,
            budget: std::time::Duration::from_secs(5),
        }
    }
}

#[derive(Clone)]
pub struct AppState {
    pool: PgPool,
    redis: ConnectionManager,
    ip_hasher: Arc<rate_limit::IpHasher>,
    simulations: Arc<tokio::sync::Semaphore>,
    requests: Arc<tokio::sync::Semaphore>,
    simulation_health: simulation_health::SimulationHealth,
    services: Arc<Services>,
}

impl AppState {
    pub fn new(pool: PgPool, redis: ConnectionManager, services: Services) -> Self {
        Self {
            pool,
            redis,
            ip_hasher: Arc::default(),
            simulations: Arc::new(tokio::sync::Semaphore::new(busy::MAX_SIMULATIONS)),
            requests: Arc::new(tokio::sync::Semaphore::new(busy::MAX_REQUESTS)),
            simulation_health: simulation_health::SimulationHealth::default(),
            services: Arc::new(services),
        }
    }

    /// Replaces the cap on requests worked on at once, so that a test can fill the server.
    #[must_use]
    pub fn with_requests_in_flight(mut self, limit: usize) -> Self {
        self.requests = Arc::new(tokio::sync::Semaphore::new(limit));
        self
    }

    /// The record the liveness probe writes and the flag feed reads.
    #[must_use]
    pub fn simulation_health(&self) -> simulation_health::SimulationHealth {
        self.simulation_health.clone()
    }

    pub(crate) fn store(&self) -> store::Store {
        store::Store::new(self.pool.clone())
    }

    pub(crate) fn now(&self) -> u64 {
        (self.services.clock)()
    }
}

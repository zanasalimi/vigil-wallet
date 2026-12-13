//! Everything the API keeps in Postgres. Each table holds public facts about contracts or an
//! unlinked push token; none holds a user address, a device or an IP.

mod flags;
mod phishing;
mod push;
mod risk;
mod vaults;

use sqlx::PgPool;

pub use flags::{FeedPage, WatcherHead};
pub use phishing::{ImportSummary, PhishingChanges, PhishingCursor};
pub use push::{PushPlatform, PushProvider, PushToken};
pub use risk::{CachedRisk, SourceMatch};

/// Flags and phishing changes older than this are dropped, and a cursor older than this is
/// answered with `gone`.
pub const RETENTION_SECS: u64 = 90 * 24 * 60 * 60;
/// Push tokens not registered again within this are dropped.
pub const PUSH_TOKEN_TTL_SECS: u64 = 60 * 24 * 60 * 60;
/// How long a vault stays in the watch set unless it is added again.
pub const VAULT_WATCH_SECS: u64 = 30 * 24 * 60 * 60;
/// How long a lapsed entry is kept after it expires. Registering it again then needs no free room,
/// so an owner who was away for a month can still come back to a set that others have filled.
pub const VAULT_WATCH_GRACE_SECS: u64 = 30 * 24 * 60 * 60;
/// Live watch entries the server accepts on one mainnet. Each one adds a log query per tick.
pub const VAULT_WATCH_LIMIT_MAINNET: u64 = 10_000;
/// The same for one testnet. Testnet contracts cost nothing to deploy, so a testnet fills up
/// far sooner and must never be able to crowd out the room a mainnet has.
pub const VAULT_WATCH_LIMIT_TESTNET: u64 = 1_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum StoreError {
    #[error("the database is unavailable")]
    Unavailable,
    #[error("a stored value is outside the range this release handles")]
    OutOfRange,
    #[error("the watch set of the chain is full")]
    WatchSetFull,
}

impl From<sqlx::Error> for StoreError {
    // The error text can quote row values, so none of it is kept.
    fn from(_: sqlx::Error) -> Self {
        Self::Unavailable
    }
}

/// The API's view of the database. It also implements the watcher's `FlagStore`.
#[derive(Clone)]
pub struct Store {
    pool: PgPool,
}

impl Store {
    #[must_use]
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

pub(crate) fn to_i64(value: u64) -> Result<i64, StoreError> {
    i64::try_from(value).map_err(|_| StoreError::OutOfRange)
}

pub(crate) fn to_u64(value: i64) -> Result<u64, StoreError> {
    u64::try_from(value).map_err(|_| StoreError::OutOfRange)
}

/// Removes what has outlived its retention. Safe to run from several replicas at once.
pub async fn prune(store: &Store, now: u64) -> Result<(), StoreError> {
    flags::prune(&store.pool, now).await?;
    phishing::prune(&store.pool, now).await?;
    push::prune(&store.pool, now).await?;
    vaults::prune(&store.pool, now).await
}

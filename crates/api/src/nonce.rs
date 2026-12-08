//! Replay protection: a nonce store in Redis and the epoch before which timestamps are refused.
//!
//! Redis keeps nonces in memory only, so a restart forgets them. The epoch is stored in Redis
//! as well: when it disappears, Redis has restarted, and the replacement is the time it was
//! noticed. Requests stamped before it could have been replayed against the lost nonces, so
//! they are refused. Keeping it in Redis rather than in the API process makes every replica
//! agree.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Weak};
use std::time::Duration;

use redis::aio::ConnectionManager;

use crate::Clock;

const EPOCH_KEY: &str = "vigil:nonce-epoch";
const NONCE_PREFIX: &str = "vigil:nonce:";
/// Longer than the ±120 s window on each side of the server's clock.
pub(crate) const NONCE_TTL_SECS: u64 = 300;
const REFRESH_EVERY: Duration = Duration::from_secs(1);

/// The oldest timestamp the server accepts, in unix seconds.
#[derive(Clone, Debug)]
pub struct NonceEpoch(Arc<AtomicU64>);

impl NonceEpoch {
    /// Reads or creates the epoch and keeps it current until every clone is dropped.
    ///
    /// # Errors
    ///
    /// Redis could not be reached, in which case the API must not start: without a nonce
    /// store it cannot refuse replays.
    pub async fn start(redis: ConnectionManager, clock: Clock) -> redis::RedisResult<Self> {
        let current = refresh(&redis, clock()).await?;
        let shared = Arc::new(AtomicU64::new(current));
        tokio::spawn(keep_fresh(Arc::downgrade(&shared), redis, clock));
        Ok(Self(shared))
    }

    #[must_use]
    pub fn get(&self) -> u64 {
        self.0.load(Ordering::Acquire)
    }
}

async fn keep_fresh(epoch: Weak<AtomicU64>, redis: ConnectionManager, clock: Clock) {
    loop {
        tokio::time::sleep(REFRESH_EVERY).await;
        let Some(epoch) = epoch.upgrade() else {
            return;
        };
        // A failed read keeps the last epoch; the nonce store fails closed on its own.
        if let Ok(value) = refresh(&redis, clock()).await {
            epoch.store(value, Ordering::Release);
        }
    }
}

async fn refresh(redis: &ConnectionManager, now: u64) -> redis::RedisResult<u64> {
    let (value,): (u64,) = redis::pipe()
        .cmd("SET")
        .arg(EPOCH_KEY)
        .arg(now)
        .arg("NX")
        .ignore()
        .cmd("GET")
        .arg(EPOCH_KEY)
        .query_async(&mut redis.clone())
        .await?;
    Ok(value)
}

/// Remembers `nonce` for the length of the window. `Ok(false)` means it was seen before.
pub(crate) async fn remember(redis: &ConnectionManager, nonce: &str) -> redis::RedisResult<bool> {
    let stored: Option<String> = redis::cmd("SET")
        .arg(format!("{NONCE_PREFIX}{nonce}"))
        .arg(1)
        .arg("NX")
        .arg("EX")
        .arg(NONCE_TTL_SECS)
        .query_async(&mut redis.clone())
        .await?;
    Ok(stored.is_some())
}

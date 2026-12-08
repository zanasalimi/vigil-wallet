//! Per-route IP buckets and global caps, counted in Redis.
//!
//! Bucket keys hold an HMAC of the client network under a random key that lives only in this
//! process and is replaced daily, so Redis never sees an address and yesterday's keys cannot be
//! linked to today's.

use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use hmac::{Hmac, KeyInit, Mac};
use redis::aio::ConnectionManager;
use sha2::Sha256;
use zeroize::Zeroizing;

use crate::error::ApiError;

const KEY_LIFETIME: Duration = Duration::from_secs(24 * 60 * 60);

/// Requests allowed per window, from one client network and from everyone together.
#[derive(Clone, Copy, Debug)]
pub struct Limit {
    pub per_ip: u64,
    pub global: u64,
    pub window: Duration,
}

#[derive(Clone)]
pub(crate) struct RouteLimiter {
    pub(crate) route: &'static str,
    pub(crate) limit: Limit,
    pub(crate) redis: ConnectionManager,
    pub(crate) hasher: Arc<IpHasher>,
    /// Whether a Redis failure lets requests through. Only health, which has to stay
    /// reachable to report that Redis is down, and the key endpoint, which is a static read,
    /// may.
    pub(crate) fail_open: bool,
}

pub(crate) async fn enforce(
    State(limiter): State<RouteLimiter>,
    request: Request,
    next: Next,
) -> Response {
    let (mut parts, body) = request.into_parts();
    let Ok(ConnectInfo(peer)) =
        ConnectInfo::<SocketAddr>::from_request_parts(&mut parts, &()).await
    else {
        return ApiError::Internal.into_response();
    };
    if let Err(error) = admit(&limiter, peer.ip()).await {
        return error.into_response();
    }
    next.run(Request::from_parts(parts, body)).await
}

/// Counts one request from `ip` against the route's buckets.
pub(crate) async fn admit(limiter: &RouteLimiter, ip: IpAddr) -> Result<(), ApiError> {
    let digest = limiter.hasher.digest(ip, Instant::now())?;
    match count(limiter, &digest).await {
        Ok(Verdict::Allowed) => Ok(()),
        Ok(Verdict::Limited { retry_after_secs }) => {
            Err(ApiError::RateLimited { retry_after_secs })
        }
        Err(_) if limiter.fail_open => Ok(()),
        Err(_) => Err(ApiError::Unavailable),
    }
}

enum Verdict {
    Allowed,
    Limited { retry_after_secs: u64 },
}

async fn count(limiter: &RouteLimiter, digest: &[u8; 32]) -> redis::RedisResult<Verdict> {
    let prefix = format!("rl:{}:", limiter.route);
    let mut client_key = prefix.clone().into_bytes();
    client_key.extend_from_slice(digest);
    let global_key = format!("{prefix}all");
    let window_secs = limiter.limit.window.as_secs().max(1);

    // Each window starts at a bucket's first request; NX keeps later requests from extending it.
    let (client_count, client_ttl, global_count, global_ttl): (u64, i64, u64, i64) = redis::pipe()
        .atomic()
        .incr(&client_key, 1)
        .cmd("EXPIRE")
        .arg(&client_key)
        .arg(window_secs)
        .arg("NX")
        .ignore()
        .ttl(&client_key)
        .incr(&global_key, 1)
        .cmd("EXPIRE")
        .arg(&global_key)
        .arg(window_secs)
        .arg("NX")
        .ignore()
        .ttl(&global_key)
        .query_async(&mut limiter.redis.clone())
        .await?;

    let retry_after = |ttl: i64| u64::try_from(ttl).unwrap_or(window_secs).max(1);
    Ok(if client_count > limiter.limit.per_ip {
        Verdict::Limited {
            retry_after_secs: retry_after(client_ttl),
        }
    } else if global_count > limiter.limit.global {
        Verdict::Limited {
            retry_after_secs: retry_after(global_ttl),
        }
    } else {
        Verdict::Allowed
    })
}

#[derive(Default)]
pub(crate) struct IpHasher {
    current: Mutex<Option<DailyKey>>,
}

struct DailyKey {
    secret: Zeroizing<[u8; 32]>,
    created: Instant,
}

impl IpHasher {
    pub(crate) fn digest(&self, ip: IpAddr, now: Instant) -> Result<[u8; 32], ApiError> {
        let mut current = self.current.lock().unwrap_or_else(PoisonError::into_inner);
        let expired = current
            .as_ref()
            .is_none_or(|key| now.saturating_duration_since(key.created) >= KEY_LIFETIME);
        if expired {
            let mut secret = Zeroizing::new([0_u8; 32]);
            getrandom::fill(secret.as_mut_slice()).map_err(|_| ApiError::Internal)?;
            *current = Some(DailyKey {
                secret,
                created: now,
            });
        }
        let key = current.as_ref().ok_or(ApiError::Internal)?;
        let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(key.secret.as_slice())
            .map_err(|_| ApiError::Internal)?;
        mac.update(&network_bytes(ip));
        Ok(mac.finalize().into_bytes().into())
    }
}

/// One IPv6 host usually holds a whole /64, so the bucket is the /64, not the address.
fn network_bytes(ip: IpAddr) -> Vec<u8> {
    match ip.to_canonical() {
        IpAddr::V4(v4) => v4.octets().to_vec(),
        IpAddr::V6(v6) => v6.octets().iter().take(8).copied().collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn same_network_same_bucket_within_a_day() {
        let hasher = IpHasher::default();
        let start = Instant::now();
        let later = start + KEY_LIFETIME - Duration::from_secs(1);
        assert_eq!(
            hasher.digest(ip("203.0.113.7"), start).unwrap(),
            hasher.digest(ip("203.0.113.7"), later).unwrap()
        );
        assert_eq!(
            hasher.digest(ip("203.0.113.7"), start).unwrap(),
            hasher.digest(ip("::ffff:203.0.113.7"), start).unwrap()
        );
        assert_eq!(
            hasher.digest(ip("2001:db8:1:2::1"), start).unwrap(),
            hasher.digest(ip("2001:db8:1:2:ffff::9"), start).unwrap()
        );
    }

    #[test]
    fn different_networks_different_buckets() {
        let hasher = IpHasher::default();
        let now = Instant::now();
        assert_ne!(
            hasher.digest(ip("203.0.113.7"), now).unwrap(),
            hasher.digest(ip("203.0.113.8"), now).unwrap()
        );
        assert_ne!(
            hasher.digest(ip("2001:db8:1:2::1"), now).unwrap(),
            hasher.digest(ip("2001:db8:1:3::1"), now).unwrap()
        );
    }

    #[test]
    fn key_is_replaced_after_a_day() {
        let hasher = IpHasher::default();
        let start = Instant::now();
        assert_ne!(
            hasher.digest(ip("203.0.113.7"), start).unwrap(),
            hasher
                .digest(ip("203.0.113.7"), start + KEY_LIFETIME)
                .unwrap()
        );
    }

    #[test]
    fn separate_processes_use_separate_keys() {
        let now = Instant::now();
        assert_ne!(
            IpHasher::default().digest(ip("203.0.113.7"), now).unwrap(),
            IpHasher::default().digest(ip("203.0.113.7"), now).unwrap()
        );
    }
}

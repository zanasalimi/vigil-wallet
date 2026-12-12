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

/// A provider hands one customer a /48 of IPv6 or a /24 of IPv4, so one operator can spread
/// across thousands of networks and reach every other bucket's limit. Their shared bucket
/// allows this many times one network's figure: room for the few real users on a prefix, not
/// for a flood.
const PREFIX_FACTOR: u64 = 4;

/// Requests allowed per window, from one client network and from everyone together. The
/// prefix a network belongs to gets a few times `per_ip` between them.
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

/// Counts one request from `ip` against both of the route's buckets in one round trip, so a
/// Redis that does not answer costs one wait.
pub(crate) async fn admit(limiter: &RouteLimiter, ip: IpAddr) -> Result<(), ApiError> {
    let buckets = [
        client_bucket(limiter, ip)?,
        prefix_bucket(limiter, ip)?,
        global_bucket(limiter),
    ];
    settle(limiter, count(limiter, &buckets, 1).await)
}

/// Counts `cost` units from `ip` against all of the route's buckets, for routes whose work
/// varies by request: the units are upstream calls, not requests.
pub(crate) async fn charge(limiter: &RouteLimiter, ip: IpAddr, cost: u64) -> Result<(), ApiError> {
    let buckets = [
        client_bucket(limiter, ip)?,
        prefix_bucket(limiter, ip)?,
        global_bucket(limiter),
    ];
    settle(limiter, count(limiter, &buckets, cost).await)
}

/// Counts one request against the sender's own and its prefix's buckets only.
pub(crate) async fn admit_client(limiter: &RouteLimiter, ip: IpAddr) -> Result<(), ApiError> {
    let buckets = [client_bucket(limiter, ip)?, prefix_bucket(limiter, ip)?];
    settle(limiter, count(limiter, &buckets, 1).await)
}

/// Counts one request against the route's shared bucket. Callers use it only for requests that
/// have already paid for the work behind it, so a sender cannot spend the cap for free.
pub(crate) async fn admit_global(limiter: &RouteLimiter) -> Result<(), ApiError> {
    let buckets = [global_bucket(limiter)];
    settle(limiter, count(limiter, &buckets, 1).await)
}

/// A counter's key and the most requests it allows in a window.
struct Bucket {
    key: Vec<u8>,
    max: u64,
}

fn client_bucket(limiter: &RouteLimiter, ip: IpAddr) -> Result<Bucket, ApiError> {
    let digest = limiter.hasher.digest(ip, Instant::now())?;
    let mut key = format!("rl:{}:", limiter.route).into_bytes();
    key.extend_from_slice(&digest);
    Ok(Bucket {
        key,
        max: limiter.limit.per_ip,
    })
}

fn prefix_bucket(limiter: &RouteLimiter, ip: IpAddr) -> Result<Bucket, ApiError> {
    let digest = limiter.hasher.prefix_digest(ip, Instant::now())?;
    let mut key = format!("rl:{}:p:", limiter.route).into_bytes();
    key.extend_from_slice(&digest);
    Ok(Bucket {
        key,
        max: limiter.limit.per_ip.saturating_mul(PREFIX_FACTOR),
    })
}

fn global_bucket(limiter: &RouteLimiter) -> Bucket {
    Bucket {
        key: format!("rl:{}:all", limiter.route).into_bytes(),
        max: limiter.limit.global,
    }
}

fn settle(limiter: &RouteLimiter, counted: redis::RedisResult<Verdict>) -> Result<(), ApiError> {
    match counted {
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

async fn count(
    limiter: &RouteLimiter,
    buckets: &[Bucket],
    cost: u64,
) -> redis::RedisResult<Verdict> {
    let window_secs = limiter.limit.window.as_secs().max(1);

    // Each window starts at a bucket's first request; NX keeps later requests from extending it.
    let mut pipeline = redis::pipe();
    pipeline.atomic();
    for bucket in buckets {
        pipeline
            .incr(&bucket.key, cost)
            .cmd("EXPIRE")
            .arg(&bucket.key)
            .arg(window_secs)
            .arg("NX")
            .ignore()
            .ttl(&bucket.key);
    }
    // Per bucket, the count after this request and the seconds left in its window.
    let answers: Vec<i64> = pipeline.query_async(&mut limiter.redis.clone()).await?;

    let mut answers = answers.into_iter();
    for bucket in buckets {
        // A reply of the wrong shape cannot happen; it is refused rather than let through.
        let (Some(used), Some(ttl)) = (answers.next(), answers.next()) else {
            return Ok(Verdict::Limited {
                retry_after_secs: window_secs,
            });
        };
        if u64::try_from(used).is_ok_and(|used| used > bucket.max) {
            return Ok(Verdict::Limited {
                retry_after_secs: u64::try_from(ttl).unwrap_or(window_secs).max(1),
            });
        }
    }
    Ok(Verdict::Allowed)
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
        self.mac(&network_bytes(ip), now)
    }

    pub(crate) fn prefix_digest(&self, ip: IpAddr, now: Instant) -> Result<[u8; 32], ApiError> {
        self.mac(&prefix_bytes(ip), now)
    }

    fn mac(&self, input: &[u8], now: Instant) -> Result<[u8; 32], ApiError> {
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
        mac.update(input);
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

/// The /24 of an IPv4 address and the /48 of an IPv6 one. The tag keeps a prefix from ever
/// hashing like a network of the same bytes.
fn prefix_bytes(ip: IpAddr) -> Vec<u8> {
    let mut bytes = vec![b'p'];
    match ip.to_canonical() {
        IpAddr::V4(v4) => bytes.extend(v4.octets().iter().take(3)),
        IpAddr::V6(v6) => bytes.extend(v6.octets().iter().take(6)),
    }
    bytes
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
    fn a_prefix_holds_every_network_inside_it_and_nothing_else() {
        let hasher = IpHasher::default();
        let now = Instant::now();
        let prefix = |text: &str| hasher.prefix_digest(ip(text), now).unwrap();
        assert_eq!(prefix("2001:db8:1:2::1"), prefix("2001:db8:1:ffff::9"));
        assert_ne!(prefix("2001:db8:1:2::1"), prefix("2001:db8:2:2::1"));
        assert_eq!(prefix("203.0.113.7"), prefix("::ffff:203.0.113.200"));
        assert_ne!(prefix("203.0.113.7"), prefix("203.0.114.7"));
        assert_ne!(
            prefix("203.0.113.7"),
            hasher.digest(ip("203.0.113.7"), now).unwrap()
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

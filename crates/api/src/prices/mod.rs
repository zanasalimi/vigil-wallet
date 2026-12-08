//! USD prices for display. The server refreshes them from its source on a schedule of its own
//! and answers every client from cache, so a request never reaches the source and reveals
//! nothing about the client's holdings. No signing, risk or fee decision reads a price.

mod coingecko;
mod decimal;
mod list;
pub(crate) mod routes;

use std::collections::HashMap;
use std::sync::Arc;

use alloy_primitives::{Address, U256};
use tokio::sync::Mutex;

use crate::chain::BoxFuture;

pub use coingecko::CoinGecko;
pub use list::TokenList;

/// A snapshot is refreshed once it is this old.
const FRESH_SECS: u64 = 300;
/// A stale snapshot is still served, with its true `as_of`, until it is this old.
const MAX_STALE_SECS: u64 = 3_600;
const MAX_HISTORY_ENTRIES: usize = 512;
const HISTORY_FRESH_SECS: u64 = 300;
/// The contract's bound on one price answer.
pub const MAX_PRICES: usize = 4_000;
/// The contract's bound on one history answer.
pub const MAX_POINTS: usize = 400;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PriceError {
    #[error("the price source could not be reached in time")]
    Unavailable,
    #[error("the price source returned data that does not parse")]
    Malformed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Range {
    Hour,
    Day,
    Week,
    Month,
    Year,
}

impl Range {
    #[must_use]
    pub fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "hour" => Self::Hour,
            "day" => Self::Day,
            "week" => Self::Week,
            "month" => Self::Month,
            "year" => Self::Year,
            _ => return None,
        })
    }

    /// How far back the chart reaches.
    #[must_use]
    pub fn span_secs(self) -> u64 {
        match self {
            Self::Hour => 3_600,
            Self::Day => 86_400,
            Self::Week => 7 * 86_400,
            Self::Month => 30 * 86_400,
            Self::Year => 365 * 86_400,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PriceEntry {
    pub chain_id: u64,
    /// `None` for the chain's native coin.
    pub token: Option<Address>,
    pub usd_e18: U256,
    pub usd_24h_ago_e18: Option<U256>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HistoryPoint {
    /// Unix seconds.
    pub at: u64,
    pub usd_e18: U256,
}

pub trait PriceSource: Send + Sync {
    /// Every token on the server's list and every native coin.
    fn current(&self) -> BoxFuture<'_, Result<Vec<PriceEntry>, PriceError>>;

    /// Points in ascending time, as the source has them.
    fn history(
        &self,
        chain_id: u64,
        token: Option<Address>,
        range: Range,
    ) -> BoxFuture<'_, Result<Vec<HistoryPoint>, PriceError>>;
}

/// The latest prices and the points of recently opened charts.
pub struct Prices {
    source: Option<Arc<dyn PriceSource>>,
    list: TokenList,
    current: Mutex<Option<Snapshot>>,
    history: Mutex<HashMap<HistoryKey, Cached>>,
}

/// A chart is identified by its chain, its token (`None` for the native coin) and its range.
type HistoryKey = (u64, Option<Address>, Range);

#[derive(Clone)]
struct Snapshot {
    entries: Arc<Vec<PriceEntry>>,
    as_of: u64,
}

struct Cached {
    fetched_at: u64,
    points: Arc<Vec<HistoryPoint>>,
}

impl Prices {
    /// `source` is `None` when no provider key is configured; every read is then unavailable.
    #[must_use]
    pub fn new(source: Option<Arc<dyn PriceSource>>, list: TokenList) -> Self {
        Self {
            source,
            list,
            current: Mutex::new(None),
            history: Mutex::new(HashMap::new()),
        }
    }

    /// The cached prices and when the source last answered, refreshing first when they are
    /// older than five minutes. The lock is held across the refresh, so a burst of requests
    /// makes one call to the source.
    ///
    /// # Errors
    ///
    /// `Unavailable` when there is no source, or when it fails and nothing recent is cached.
    pub async fn current(&self, now: u64) -> Result<(Arc<Vec<PriceEntry>>, u64), PriceError> {
        let source = self.source.as_ref().ok_or(PriceError::Unavailable)?;
        let mut cached = self.current.lock().await;
        if let Some(snapshot) = cached
            .as_ref()
            .filter(|s| now.saturating_sub(s.as_of) < FRESH_SECS)
        {
            return Ok((Arc::clone(&snapshot.entries), snapshot.as_of));
        }
        match source.current().await {
            Ok(entries) if entries.len() <= MAX_PRICES => {
                let snapshot = Snapshot {
                    entries: Arc::new(entries),
                    as_of: now,
                };
                let answer = (Arc::clone(&snapshot.entries), snapshot.as_of);
                *cached = Some(snapshot);
                Ok(answer)
            }
            _ => cached
                .as_ref()
                .filter(|s| now.saturating_sub(s.as_of) < MAX_STALE_SECS)
                .map(|s| (Arc::clone(&s.entries), s.as_of))
                .ok_or(PriceError::Unavailable),
        }
    }

    /// The points for one token. A token off the server's list has none, and the source is
    /// not asked about it.
    ///
    /// # Errors
    ///
    /// `Unavailable` when there is no source or it fails.
    pub async fn history(
        &self,
        chain_id: u64,
        token: Option<Address>,
        range: Range,
        now: u64,
    ) -> Result<(Arc<Vec<HistoryPoint>>, u64), PriceError> {
        let source = self.source.as_ref().ok_or(PriceError::Unavailable)?;
        if !self.list.contains(chain_id, token) {
            return Ok((Arc::new(Vec::new()), now));
        }
        let key = (chain_id, token, range);
        let mut cache = self.history.lock().await;
        if let Some(hit) = cache
            .get(&key)
            .filter(|hit| now.saturating_sub(hit.fetched_at) < HISTORY_FRESH_SECS)
        {
            return Ok((Arc::clone(&hit.points), hit.fetched_at));
        }
        let points = Arc::new(downsample(
            source.history(chain_id, token, range).await?,
            range,
            now,
        ));
        if cache.len() >= MAX_HISTORY_ENTRIES {
            cache.clear();
        }
        cache.insert(
            key,
            Cached {
                fetched_at: now,
                points: Arc::clone(&points),
            },
        );
        Ok((points, now))
    }
}

/// Keeps the points inside the range, strictly ascending in time, and at most 400 of them,
/// spread evenly.
fn downsample(mut points: Vec<HistoryPoint>, range: Range, now: u64) -> Vec<HistoryPoint> {
    let oldest = now.saturating_sub(range.span_secs());
    points.retain(|point| point.at >= oldest);
    points.sort_by_key(|point| point.at);
    points.dedup_by_key(|point| point.at);
    if points.len() <= MAX_POINTS {
        return points;
    }
    let last = points.len() - 1;
    (0..MAX_POINTS)
        .filter_map(|i| points.get(i * last / (MAX_POINTS - 1)).copied())
        .collect()
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use super::*;

    struct Stub {
        calls: AtomicU32,
        fail: std::sync::atomic::AtomicBool,
    }

    impl PriceSource for Stub {
        fn current(&self) -> BoxFuture<'_, Result<Vec<PriceEntry>, PriceError>> {
            Box::pin(async {
                self.calls.fetch_add(1, Ordering::SeqCst);
                if self.fail.load(Ordering::SeqCst) {
                    return Err(PriceError::Unavailable);
                }
                Ok(vec![PriceEntry {
                    chain_id: 1,
                    token: None,
                    usd_e18: U256::from(1),
                    usd_24h_ago_e18: None,
                }])
            })
        }

        fn history(
            &self,
            _: u64,
            _: Option<Address>,
            _: Range,
        ) -> BoxFuture<'_, Result<Vec<HistoryPoint>, PriceError>> {
            Box::pin(async {
                self.calls.fetch_add(1, Ordering::SeqCst);
                Ok((0..1_000)
                    .map(|i| HistoryPoint {
                        at: 1_000 + i,
                        usd_e18: U256::from(i),
                    })
                    .rev()
                    .collect())
            })
        }
    }

    fn prices(stub: &Arc<Stub>) -> Prices {
        Prices::new(Some(stub.clone()), TokenList::embedded().unwrap())
    }

    fn stub() -> Arc<Stub> {
        Arc::new(Stub {
            calls: AtomicU32::new(0),
            fail: false.into(),
        })
    }

    #[tokio::test]
    async fn requests_within_five_minutes_share_one_fetch() {
        let stub = stub();
        let prices = prices(&stub);
        let (_, as_of) = prices.current(10_000).await.unwrap();
        prices.current(10_299).await.unwrap();
        assert_eq!(stub.calls.load(Ordering::SeqCst), 1);
        assert_eq!(as_of, 10_000);
        prices.current(10_300).await.unwrap();
        assert_eq!(stub.calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn a_failing_source_serves_the_old_snapshot_for_an_hour_then_nothing() {
        let stub = stub();
        let prices = prices(&stub);
        prices.current(10_000).await.unwrap();
        stub.fail.store(true, Ordering::SeqCst);
        let (_, as_of) = prices.current(10_400).await.unwrap();
        assert_eq!(
            as_of, 10_000,
            "as_of keeps the time the source last answered"
        );
        assert_eq!(prices.current(13_599).await.map(|(_, at)| at), Ok(10_000));
        assert_eq!(
            prices.current(13_600).await.err(),
            Some(PriceError::Unavailable)
        );
    }

    #[tokio::test]
    async fn without_a_source_everything_is_unavailable() {
        let prices = Prices::new(None, TokenList::embedded().unwrap());
        assert_eq!(prices.current(1).await.err(), Some(PriceError::Unavailable));
        assert_eq!(
            prices.history(1, None, Range::Day, 1).await.err(),
            Some(PriceError::Unavailable)
        );
    }

    #[tokio::test]
    async fn history_is_ascending_bounded_and_cached() {
        let stub = stub();
        let prices = prices(&stub);
        let (points, _) = prices.history(1, None, Range::Week, 2_000).await.unwrap();
        assert_eq!(points.len(), MAX_POINTS);
        assert!(points.windows(2).all(|pair| pair[0].at < pair[1].at));
        assert_eq!(points.first().map(|p| p.at), Some(1_000));
        assert_eq!(points.last().map(|p| p.at), Some(1_999));
        prices.history(1, None, Range::Week, 2_100).await.unwrap();
        assert_eq!(stub.calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_token_off_the_list_has_no_points_and_costs_no_fetch() {
        let stub = stub();
        let prices = prices(&stub);
        let unlisted = Some(Address::repeat_byte(9));
        let (points, _) = prices
            .history(1, unlisted, Range::Day, 2_000)
            .await
            .unwrap();
        assert!(points.is_empty());
        assert_eq!(stub.calls.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn ranges_parse_exactly() {
        for (text, range) in [
            ("hour", Range::Hour),
            ("day", Range::Day),
            ("week", Range::Week),
            ("month", Range::Month),
            ("year", Range::Year),
        ] {
            assert_eq!(Range::parse(text), Some(range));
        }
        for bad in ["", "Hour", "hours", "all", " day"] {
            assert_eq!(Range::parse(bad), None);
        }
    }
}

//! Block-explorer log indexers for the approvals history.
//!
//! A free RPC answers `eth_getLogs` over a few thousand blocks at a time, so reading an
//! owner's whole history from block zero takes hours on a test network with a head in the
//! hundreds of millions. Explorers index logs by topic and answer the same question in one
//! call. They speak the Etherscan log API: Etherscan itself (one key, every chain it serves for
//! free) and Blockscout instances (no key).
//!
//! An explorer is trusted like an RPC: it can leave a log out, which costs a wrong or missing
//! row, never funds, because the app reads each allowance on-chain before showing it. Every
//! log is therefore checked against the question that was asked, and anything that does not
//! fit fails the whole read so the caller falls back to the RPC scan instead of presenting a
//! partial history as complete.
//!
//! Explorers are slow and strict, and a keyless Blockscout allows only a handful of calls per
//! window, so the indexer protects itself and its callers: one gate per provider spaces the
//! calls without reserving time past the caller's deadline, a few callers at most are served at
//! once while the rest wait for a turn until their own deadline, a chain whose explorer
//! refuses or rate limits is skipped for a few minutes, and an owner whose read ran out of time
//! waiting behind others is not sent back to the explorer for a minute.
//!
//! Every event the scan reads has the owner as its first indexed argument, so one question per
//! page (all events of the owner) replaces one per event: the explorer's three calls a second
//! are the scarce thing, not the size of the answer. The events that are not wanted (an owner's
//! transfers come back too) are dropped here.
//!
//! The API key is a secret: it appears in the request URL only, errors carry no text from the
//! HTTP stack, and nothing here logs a URL.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::{Arc, Mutex as StdMutex, PoisonError};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use alloy_primitives::{Address, B256, Bytes, hex};
use alloy_transport_http::reqwest::{Client, StatusCode, redirect};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use serde_json::Value;
use tokio::sync::{Mutex, Semaphore, SemaphorePermit};
use tokio::time::{Instant, timeout_at};
use url::Url;

use crate::chain::{BoxFuture, ChainLog, LogFilter};

/// Logs per explorer page. Etherscan caps `page * offset` at 10,000, so deep paging is never
/// used: a full page moves `fromBlock` forward instead.
const PAGE_SIZE: usize = 1_000;
/// Bound on pages for one read. The owner's transfers come back with the events that are
/// wanted, so a very active owner fills pages with logs that are dropped; past this the RPC
/// scan, which only reads the wanted events, is the better way to read that history.
const MAX_PAGES: usize = 20;
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
/// More event data than any event the scan reads carries.
const MAX_DATA_BYTES: usize = 1_024;
const MAX_TOPICS: usize = 4;
/// One call. A cold page of a busy owner took about five seconds from Blockscout when measured,
/// a warm one about two, so four seconds failed exactly the reads that matter.
const CALL_TIMEOUT: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// Callers served at once. A request past this falls back to the RPC instead of queueing.
const MAX_CONCURRENT_CALLERS: usize = 4;
/// How long a chain is skipped after its explorer rate limits or refuses.
const BREAKER_COOLDOWN: Duration = Duration::from_secs(300);
/// How long the explorer's indexed height is reused. A hostile explorer can only make it lower,
/// and the caller caps it below the head anyway, so a stale answer costs a little completeness
/// at the tip, which the RPC scan covers.
const HEIGHT_TTL: Duration = Duration::from_secs(15);
/// How long an owner whose read ran out of time under load is kept off the explorer.
const BUSY_PAUSE: Duration = Duration::from_secs(60);
/// Owners remembered as busy at once, so a caller cannot grow the table without bound.
const MAX_BUSY_OWNERS: usize = 1_024;
/// The newest block asked for by time is this far in the past, so a clock that runs ahead of
/// the explorer's never asks for a block that does not exist yet.
const TIP_LOOKBACK_SECS: u64 = 30;
/// Etherscan's free plan allows three calls a second for the whole key.
const ETHERSCAN_SPACING: Duration = Duration::from_millis(350);
const RATE_LIMIT_ATTEMPTS: u32 = 3;
const RATE_LIMIT_BACKOFF: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum IndexerError {
    #[error("no log indexer serves this chain")]
    Unsupported,
    #[error("the indexer could not be reached in time ({0})")]
    Unavailable(Cause),
    #[error("the indexer is rate limiting")]
    RateLimited,
    #[error("the indexer returned data that does not fit the question")]
    Malformed,
    #[error("the indexer refused the request")]
    Rejected,
}

/// Why an indexer was unavailable. For the operator log only: it never carries a URL, an
/// address or text from the explorer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Cause {
    #[error("no call slot before the deadline")]
    GateDeadline,
    #[error("no free place among the callers before the deadline")]
    PermitWait,
    #[error("the read deadline passed")]
    Deadline,
    #[error("the call timed out")]
    Timeout,
    #[error("the connection failed")]
    Connect,
    #[error("the request could not be completed")]
    Request,
    #[error("the answer could not be read")]
    Body,
    #[error("HTTP status {0}xx")]
    HttpStatus(u16),
    #[error("one block holds more logs than a page")]
    PageFilledByOneBlock,
    #[error("more pages than a read may take")]
    TooManyPages,
    #[error("the explorer refused this query")]
    QueryRefused,
    #[error("an empty answer with no explanation")]
    Unexplained,
    #[error("the chain is skipped after a refusal")]
    ChainSkipped,
    #[error("the owner is paused after running out of time")]
    OwnerPaused,
    #[error("the HTTP client could not be built")]
    Client,
}

impl Cause {
    /// A failure of time spent waiting on other callers or on the explorer's pace, as opposed to
    /// one that belongs to the query. Only these pause an owner.
    #[must_use]
    pub const fn is_contention(self) -> bool {
        matches!(self, Self::GateDeadline | Self::PermitWait | Self::Deadline)
    }
}

impl IndexerError {
    /// Whether the read ran out of time waiting rather than failing on its own.
    #[must_use]
    pub const fn is_contention(self) -> bool {
        matches!(self, Self::Unavailable(cause) if cause.is_contention())
    }
}

/// What a caller will spend on one indexed read.
#[derive(Debug, Clone, Copy)]
pub struct Limits {
    /// Nothing is reserved, waited for or sent past this instant.
    pub deadline: Instant,
    /// More logs than this fails the read, so a huge history is not held in memory.
    pub max_logs: usize,
}

/// Where the history of one owner can be read faster than from an RPC.
pub trait LogIndexer: Send + Sync {
    /// Whether the chain has an indexer in this configuration right now.
    fn covers(&self, chain_id: u64) -> bool;

    /// The newest block the explorer has indexed. Its answer to a log question is complete only
    /// up to here: a lagging explorer answers "nothing" for blocks it has not read yet.
    fn indexed_height(
        &self,
        chain_id: u64,
        deadline: Instant,
    ) -> BoxFuture<'_, Result<u64, IndexerError>>;

    /// The logs matching any of `filters`. Every filter names the same owner (`topic1`) and the
    /// same block range; a filter lists the events it wants (`topic0`) and optionally the
    /// emitters. Logs come back deduplicated, in no set order.
    fn logs(
        &self,
        chain_id: u64,
        filters: Vec<LogFilter>,
        limits: Limits,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, IndexerError>>;

    /// Whether this owner was recently kept off the explorer because its read ran out of time
    /// behind other callers.
    fn paused(&self, _chain_id: u64, _owner: Address) -> bool {
        false
    }

    /// Keeps this owner off the explorer for a short while. Scoped to the owner, so one caller
    /// cannot switch the explorer off for anyone else.
    fn pause(&self, _chain_id: u64, _owner: Address) {}
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Provider {
    Etherscan,
    Blockscout,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Endpoint {
    provider: Provider,
    base: &'static str,
}

/// The built-in table. Etherscan's free plan serves Ethereum, Arbitrum, Polygon and their test
/// networks; Base and OP Mainnet are paid there, so those chains use Blockscout. Redirecting
/// hosts are listed by their final address because redirects are never followed.
fn endpoint(chain_id: u64) -> Option<Endpoint> {
    let etherscan = Endpoint {
        provider: Provider::Etherscan,
        base: "https://api.etherscan.io/v2/api",
    };
    let blockscout = |base| Endpoint {
        provider: Provider::Blockscout,
        base,
    };
    match chain_id {
        1 | 137 | 42_161 | 11_155_111 | 80_002 | 421_614 => Some(etherscan),
        84_532 => Some(blockscout("https://base-sepolia.blockscout.com/api")),
        11_155_420 => Some(blockscout("https://testnet-explorer.optimism.io/api")),
        8_453 => Some(blockscout("https://base.blockscout.com/api")),
        10 => Some(blockscout("https://explorer.optimism.io/api")),
        _ => None,
    }
}

/// One HTTPS GET. A trait so tests answer without a network.
pub trait Transport: Send + Sync {
    fn get(&self, url: Url) -> BoxFuture<'_, Result<Vec<u8>, IndexerError>>;
}

/// The real transport: HTTPS only, no redirects, a size cap and a timeout.
pub struct HttpTransport {
    http: Client,
}

impl HttpTransport {
    /// # Errors
    ///
    /// `Unavailable` when the HTTP client cannot be built.
    pub fn new() -> Result<Self, IndexerError> {
        let http = Client::builder()
            .redirect(redirect::Policy::none())
            .https_only(true)
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(CALL_TIMEOUT)
            .user_agent("vigil-api")
            .build()
            .map_err(|_| IndexerError::Unavailable(Cause::Client))?;
        Ok(Self { http })
    }
}

impl Transport for HttpTransport {
    fn get(&self, url: Url) -> BoxFuture<'_, Result<Vec<u8>, IndexerError>> {
        Box::pin(async move {
            if url.scheme() != "https" {
                return Err(IndexerError::Rejected);
            }
            // Every error below is replaced by our own: the HTTP stack's text repeats the URL,
            // and the URL holds the key.
            let mut response = self.http.get(url).send().await.map_err(|error| {
                IndexerError::Unavailable(if error.is_timeout() {
                    Cause::Timeout
                } else if error.is_connect() {
                    Cause::Connect
                } else {
                    Cause::Request
                })
            })?;
            match response.status() {
                status if status.is_success() => {}
                StatusCode::TOO_MANY_REQUESTS => return Err(IndexerError::RateLimited),
                status => {
                    return Err(IndexerError::Unavailable(Cause::HttpStatus(
                        status.as_u16() / 100,
                    )));
                }
            }
            let mut body = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|error| {
                IndexerError::Unavailable(if error.is_timeout() {
                    Cause::Timeout
                } else {
                    Cause::Body
                })
            })? {
                append_capped(&mut body, &chunk)?;
            }
            Ok(body)
        })
    }
}

fn append_capped(body: &mut Vec<u8>, chunk: &[u8]) -> Result<(), IndexerError> {
    if body.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
        return Err(IndexerError::Malformed);
    }
    body.extend_from_slice(chunk);
    Ok(())
}

/// Spaces calls out and pushes everyone back when the explorer says it is rate limiting. One
/// per provider, shared by every request, because the limit belongs to the key, not the caller.
struct Gate {
    spacing: Duration,
    next: Mutex<Instant>,
}

impl Gate {
    fn new(spacing: Duration) -> Self {
        Self {
            spacing,
            next: Mutex::new(Instant::now()),
        }
    }

    /// Takes the next slot, or fails without taking one when it falls past `deadline`. A slot
    /// reserved beyond what the caller will wait for would only delay everyone behind it.
    async fn wait(&self, deadline: Instant) -> Result<(), IndexerError> {
        let slot = {
            let mut next = self.next.lock().await;
            let slot = (*next).max(Instant::now());
            if slot > deadline {
                return Err(IndexerError::Unavailable(Cause::GateDeadline));
            }
            *next = slot + self.spacing;
            slot
        };
        tokio::time::sleep_until(slot).await;
        Ok(())
    }

    async fn back_off(&self, delay: Duration) {
        let mut next = self.next.lock().await;
        *next = (*next).max(Instant::now() + delay);
    }
}

/// Owners whose read recently ran out of time waiting behind other callers, per chain, and until
/// when. Their next page would wait behind the same crowd and run out again, so it goes to the
/// RPC straight away. Only waiting counts: a failure that belongs to the query pauses nothing.
#[derive(Default)]
struct Busy {
    until: StdMutex<BTreeMap<(u64, B256), Instant>>,
}

impl Busy {
    fn is_paused(&self, chain_id: u64, owner: B256) -> bool {
        let table = self.until.lock().unwrap_or_else(PoisonError::into_inner);
        table
            .get(&(chain_id, owner))
            .is_some_and(|until| Instant::now() < *until)
    }

    fn pause(&self, chain_id: u64, owner: B256) {
        let mut table = self.until.lock().unwrap_or_else(PoisonError::into_inner);
        let now = Instant::now();
        if table.len() >= MAX_BUSY_OWNERS {
            table.retain(|_, until| now < *until);
        }
        // A full table of live entries is left alone: the owner is read through the explorer
        // again, which costs time and nothing else.
        if table.len() < MAX_BUSY_OWNERS || table.contains_key(&(chain_id, owner)) {
            table.insert((chain_id, owner), now + BUSY_PAUSE);
        }
    }
}

/// The explorer's indexed height per chain, so the callers of a busy moment share one call.
#[derive(Default)]
struct Heights {
    seen: StdMutex<BTreeMap<u64, (u64, Instant)>>,
}

impl Heights {
    fn fresh(&self, chain_id: u64) -> Option<u64> {
        let seen = self.seen.lock().unwrap_or_else(PoisonError::into_inner);
        seen.get(&chain_id)
            .filter(|(_, at)| at.elapsed() < HEIGHT_TTL)
            .map(|(height, _)| *height)
    }

    fn remember(&self, chain_id: u64, height: u64) {
        let mut seen = self.seen.lock().unwrap_or_else(PoisonError::into_inner);
        seen.insert(chain_id, (height, Instant::now()));
    }
}

/// Chains whose explorer recently rate limited or refused, and until when. Asking again at once
/// only repeats the refusal and spends the caller's time.
#[derive(Default)]
struct Breaker {
    open_until: StdMutex<BTreeMap<u64, Instant>>,
}

impl Breaker {
    fn is_open(&self, chain_id: u64) -> bool {
        let open = self
            .open_until
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        open.get(&chain_id)
            .is_some_and(|until| Instant::now() < *until)
    }

    fn trip(&self, chain_id: u64) {
        let mut open = self
            .open_until
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        open.insert(chain_id, Instant::now() + BREAKER_COOLDOWN);
    }
}

pub struct ExplorerIndexer {
    transport: Arc<dyn Transport>,
    key: Option<SecretString>,
    etherscan: Gate,
    blockscout: Gate,
    breaker: Breaker,
    busy: Busy,
    heights: Heights,
    callers: Semaphore,
    page_size: usize,
}

// The key never appears: only whether there is one.
impl fmt::Debug for ExplorerIndexer {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ExplorerIndexer")
            .field("etherscan", &self.key.is_some())
            .finish_non_exhaustive()
    }
}

impl ExplorerIndexer {
    /// Blockscout chains always have an indexer; Etherscan chains only with a key.
    ///
    /// # Errors
    ///
    /// `Unavailable` when the HTTP client cannot be built.
    pub fn new(key: Option<SecretString>) -> Result<Self, IndexerError> {
        Ok(Self::with_transport(Arc::new(HttpTransport::new()?), key))
    }

    #[must_use]
    pub fn with_transport(transport: Arc<dyn Transport>, key: Option<SecretString>) -> Self {
        Self {
            transport,
            key,
            etherscan: Gate::new(ETHERSCAN_SPACING),
            blockscout: Gate::new(Duration::ZERO),
            breaker: Breaker::default(),
            busy: Busy::default(),
            heights: Heights::default(),
            callers: Semaphore::new(MAX_CONCURRENT_CALLERS),
            page_size: PAGE_SIZE,
        }
    }

    /// Smaller pages, so tests reach the paging path with a few logs.
    #[must_use]
    pub fn with_page_size(mut self, page_size: usize) -> Self {
        self.page_size = page_size.max(1);
        self
    }

    fn endpoint_for(&self, chain_id: u64) -> Option<Endpoint> {
        endpoint(chain_id)
            .filter(|found| found.provider == Provider::Blockscout || self.key.is_some())
    }

    fn gate(&self, provider: Provider) -> &Gate {
        match provider {
            Provider::Etherscan => &self.etherscan,
            Provider::Blockscout => &self.blockscout,
        }
    }

    /// A place among the callers served at once. One app opening fans out a scan per network and
    /// wallet, so a caller waits for a free place rather than leaving at once, but never past
    /// what it will wait for anyway.
    async fn turn(&self, deadline: Instant) -> Result<SemaphorePermit<'_>, IndexerError> {
        match tokio::time::timeout_at(deadline, self.callers.acquire()).await {
            Ok(Ok(permit)) => Ok(permit),
            _ => Err(IndexerError::Unavailable(Cause::PermitWait)),
        }
    }

    /// The endpoint to use now: the chain has one and has not just been refused.
    fn usable(&self, chain_id: u64) -> Result<Endpoint, IndexerError> {
        let endpoint = self
            .endpoint_for(chain_id)
            .ok_or(IndexerError::Unsupported)?;
        if self.breaker.is_open(chain_id) {
            return Err(IndexerError::Unavailable(Cause::ChainSkipped));
        }
        Ok(endpoint)
    }

    fn url(
        &self,
        endpoint: Endpoint,
        chain_id: u64,
        question: &Query,
        from_block: u64,
        page_size: usize,
    ) -> Result<Url, IndexerError> {
        let mut url = Url::parse(endpoint.base).map_err(|_| IndexerError::Rejected)?;
        {
            let mut query = url.query_pairs_mut();
            if endpoint.provider == Provider::Etherscan {
                query.append_pair("chainid", &chain_id.to_string());
            }
            query
                .append_pair("module", "logs")
                .append_pair("action", "getLogs")
                .append_pair("fromBlock", &from_block.to_string())
                .append_pair("toBlock", &question.to_block.to_string())
                .append_pair("topic1", &format!("{:#x}", question.owner))
                .append_pair("page", "1")
                .append_pair("offset", &page_size.to_string());
            self.append_key(&mut query, endpoint);
        }
        Ok(url)
    }

    fn append_key(
        &self,
        query: &mut url::form_urlencoded::Serializer<'_, url::UrlQuery<'_>>,
        endpoint: Endpoint,
    ) {
        if endpoint.provider == Provider::Etherscan
            && let Some(key) = &self.key
        {
            query.append_pair("apikey", key.expose_secret());
        }
    }

    fn tip_url(&self, endpoint: Endpoint, chain_id: u64) -> Result<Url, IndexerError> {
        let mut url = Url::parse(endpoint.base).map_err(|_| IndexerError::Rejected)?;
        {
            let mut query = url.query_pairs_mut();
            match endpoint.provider {
                // Etherscan's block-number proxy answers from a node, not from the index the
                // logs come from, so the index is asked which block it holds for "now".
                Provider::Etherscan => {
                    let now = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map_or(0, |elapsed| elapsed.as_secs());
                    query
                        .append_pair("chainid", &chain_id.to_string())
                        .append_pair("module", "block")
                        .append_pair("action", "getblocknobytime")
                        .append_pair(
                            "timestamp",
                            &now.saturating_sub(TIP_LOOKBACK_SECS).to_string(),
                        )
                        .append_pair("closest", "before");
                }
                Provider::Blockscout => {
                    query
                        .append_pair("module", "block")
                        .append_pair("action", "eth_block_number");
                }
            }
            self.append_key(&mut query, endpoint);
        }
        Ok(url)
    }

    /// One GET inside the gate and the caller's deadline. A rate limit is retried with a back-off
    /// where the limit is per second (Etherscan); Blockscout's keyless window lasts minutes, so
    /// a retry would only burn the caller's time and the chain is skipped instead.
    async fn fetch<T>(
        &self,
        endpoint: Endpoint,
        chain_id: u64,
        deadline: Instant,
        url: impl Fn() -> Result<Url, IndexerError>,
        parse: impl Fn(&[u8]) -> Result<T, IndexerError>,
    ) -> Result<T, IndexerError> {
        let gate = self.gate(endpoint.provider);
        let attempts = match endpoint.provider {
            Provider::Etherscan => RATE_LIMIT_ATTEMPTS,
            Provider::Blockscout => 1,
        };
        let mut delay = RATE_LIMIT_BACKOFF;
        let mut attempt = 1;
        loop {
            gate.wait(deadline).await?;
            let outcome = match timeout_at(deadline, self.transport.get(url()?)).await {
                Ok(Ok(body)) => parse(&body),
                Ok(Err(error)) => Err(error),
                Err(_) => Err(IndexerError::Unavailable(Cause::Deadline)),
            };
            match outcome {
                Err(IndexerError::RateLimited) if attempt < attempts => {
                    gate.back_off(delay).await;
                    delay = delay.saturating_mul(2);
                    attempt += 1;
                }
                Err(error @ (IndexerError::RateLimited | IndexerError::Rejected)) => {
                    self.breaker.trip(chain_id);
                    return Err(error);
                }
                other => return other,
            }
        }
    }

    /// Every wanted log of the question, a page at a time.
    async fn collect(
        &self,
        endpoint: Endpoint,
        chain_id: u64,
        question: &Query,
        limits: Limits,
    ) -> Result<Vec<ChainLog>, IndexerError> {
        let mut found: BTreeMap<(u64, u64, B256), ChainLog> = BTreeMap::new();
        let mut from = question.from_block;
        for _ in 0..MAX_PAGES {
            if from > question.to_block {
                return Ok(found.into_values().collect());
            }
            let page = self
                .fetch(
                    endpoint,
                    chain_id,
                    limits.deadline,
                    || self.url(endpoint, chain_id, question, from, self.page_size),
                    |body| parse(body, question, from),
                )
                .await?;
            let full = page.rows >= self.page_size;
            for log in page.logs {
                found.insert((log.block_number, log.log_index, log.tx_hash), log);
                if found.len() > limits.max_logs {
                    return Err(IndexerError::Malformed);
                }
            }
            match (full, page.last_block) {
                (true, Some(last)) if last > from => {
                    // The last block may hold more logs than the page did, so it is read
                    // again; the map drops the ones already seen.
                    from = last;
                }
                // A full page that never leaves one block cannot be read to the end.
                (true, _) => {
                    return Err(IndexerError::Unavailable(Cause::PageFilledByOneBlock));
                }
                (false, _) => return Ok(found.into_values().collect()),
            }
        }
        Err(IndexerError::Unavailable(Cause::TooManyPages))
    }
}

impl LogIndexer for ExplorerIndexer {
    fn covers(&self, chain_id: u64) -> bool {
        self.endpoint_for(chain_id).is_some() && !self.breaker.is_open(chain_id)
    }

    fn paused(&self, chain_id: u64, owner: Address) -> bool {
        self.busy.is_paused(chain_id, owner.into_word())
    }

    fn pause(&self, chain_id: u64, owner: Address) {
        self.busy.pause(chain_id, owner.into_word());
    }

    fn indexed_height(
        &self,
        chain_id: u64,
        deadline: Instant,
    ) -> BoxFuture<'_, Result<u64, IndexerError>> {
        Box::pin(async move {
            let endpoint = self.usable(chain_id)?;
            if let Some(height) = self.heights.fresh(chain_id) {
                return Ok(height);
            }
            let _permit = self.turn(deadline).await?;
            let height = self
                .fetch(
                    endpoint,
                    chain_id,
                    deadline,
                    || self.tip_url(endpoint, chain_id),
                    |body| parse_tip(body, endpoint.provider),
                )
                .await?;
            self.heights.remember(chain_id, height);
            Ok(height)
        })
    }

    fn logs(
        &self,
        chain_id: u64,
        filters: Vec<LogFilter>,
        limits: Limits,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, IndexerError>> {
        Box::pin(async move {
            let endpoint = self.usable(chain_id)?;
            let question = Query::from_filters(&filters)?;
            let _permit = self.turn(limits.deadline).await?;
            self.collect(endpoint, chain_id, &question, limits).await
        })
    }
}

/// The newest indexed block an explorer reports. Blockscout answers a JSON-RPC style
/// `{"result":"0x.."}`, Etherscan its usual envelope with a decimal block.
fn parse_tip(body: &[u8], provider: Provider) -> Result<u64, IndexerError> {
    let envelope: Envelope = serde_json::from_slice(body).map_err(|_| IndexerError::Malformed)?;
    let Value::String(text) = envelope.result else {
        return Err(IndexerError::Malformed);
    };
    match provider {
        Provider::Blockscout => quantity(&text),
        Provider::Etherscan if envelope.status == "1" => {
            text.parse::<u64>().map_err(|_| IndexerError::Malformed)
        }
        Provider::Etherscan => Err(refusal(&text)),
    }
}

/// Etherscan's status 0 text as an error. Only refusals that concern the whole key (a limit, a
/// bad key) are `RateLimited` or `Rejected` and open the breaker; anything else, such as a
/// query timeout for an owner with a huge history, is about that one question, so a single
/// request cannot switch the explorer off for everyone.
fn refusal(text: &str) -> IndexerError {
    let text = text.to_ascii_lowercase();
    if text.contains("api key") {
        IndexerError::Rejected
    } else if text.contains("rate limit") || text.contains("daily") {
        IndexerError::RateLimited
    } else {
        IndexerError::Unavailable(Cause::QueryRefused)
    }
}

/// What one explorer query asks: everything the owner's address opens, of which only the events
/// of `wanted` are kept. The explorer is asked by owner alone because that is one call where one
/// per event would be four.
#[derive(Debug, Clone)]
struct Query {
    owner: B256,
    from_block: u64,
    to_block: u64,
    wanted: Vec<Wanted>,
}

/// One kind of event the caller wants, from any emitter when `emitters` is empty.
#[derive(Debug, Clone)]
struct Wanted {
    topic0: Vec<B256>,
    emitters: Vec<Address>,
}

impl Query {
    fn from_filters(filters: &[LogFilter]) -> Result<Self, IndexerError> {
        let first = filters.first().ok_or(IndexerError::Rejected)?;
        let owner = first.topic1.ok_or(IndexerError::Rejected)?;
        let mut wanted = Vec::with_capacity(filters.len());
        for filter in filters {
            if filter.topic1 != Some(owner)
                || filter.from_block != first.from_block
                || filter.to_block != first.to_block
                || filter.topic0.is_empty()
            {
                return Err(IndexerError::Rejected);
            }
            wanted.push(Wanted {
                topic0: filter.topic0.clone(),
                emitters: filter.addresses.clone(),
            });
        }
        Ok(Self {
            owner,
            from_block: first.from_block,
            to_block: first.to_block,
            wanted,
        })
    }

    fn wants(&self, topic0: B256, emitter: Address) -> bool {
        self.wanted.iter().any(|kind| {
            kind.topic0.contains(&topic0)
                && (kind.emitters.is_empty() || kind.emitters.contains(&emitter))
        })
    }
}

#[derive(Deserialize)]
struct Envelope {
    #[serde(default)]
    status: String,
    #[serde(default)]
    message: String,
    #[serde(default)]
    result: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLog {
    address: String,
    topics: Vec<Option<String>>,
    data: String,
    block_number: String,
    log_index: String,
    transaction_hash: String,
}

/// One page of an explorer's answer: how many rows it had, the highest block among them and the
/// wanted logs.
struct Page {
    rows: usize,
    last_block: Option<u64>,
    logs: Vec<ChainLog>,
}

/// An explorer's answer as logs, each checked against the question. A row of another event is
/// not an error (the owner's transfers come with its approvals) but every row must still be the
/// owner's, inside the range and in block order.
fn parse(body: &[u8], question: &Query, from_block: u64) -> Result<Page, IndexerError> {
    let envelope: Envelope = serde_json::from_slice(body).map_err(|_| IndexerError::Malformed)?;
    let rows = match envelope.result {
        Value::Array(rows) => rows,
        Value::String(text) if envelope.status != "1" => {
            return Err(refusal(&text));
        }
        _ => return Err(IndexerError::Malformed),
    };
    if rows.is_empty() {
        // "No records found" and "No logs found" carry status 0 and are a real, empty answer.
        // Any other status 0 with no rows is an error the explorer chose not to explain.
        let nothing = envelope.status == "1"
            || matches!(
                envelope.message.as_str(),
                "No records found" | "No logs found"
            );
        return if nothing {
            Ok(Page {
                rows: 0,
                last_block: None,
                logs: Vec::new(),
            })
        } else {
            Err(IndexerError::Unavailable(Cause::Unexplained))
        };
    }
    let count = rows.len();
    let mut logs = Vec::new();
    let mut previous = from_block;
    for row in rows {
        let raw: RawLog = serde_json::from_value(row).map_err(|_| IndexerError::Malformed)?;
        let (block_number, log) = check(raw, question, from_block)?;
        // The page boundary logic reads "the last log" as the highest block.
        if block_number < previous {
            return Err(IndexerError::Malformed);
        }
        previous = block_number;
        logs.extend(log);
    }
    Ok(Page {
        rows: count,
        last_block: Some(previous),
        logs,
    })
}

/// The row's block and, when it is an event the question wants, the log.
fn check(
    raw: RawLog,
    question: &Query,
    from_block: u64,
) -> Result<(u64, Option<ChainLog>), IndexerError> {
    let address: Address = raw.address.parse().map_err(|_| IndexerError::Malformed)?;
    let mut topics = Vec::with_capacity(MAX_TOPICS);
    let mut ended = false;
    for topic in &raw.topics {
        match topic {
            Some(text) if !ended => {
                topics.push(text.parse::<B256>().map_err(|_| IndexerError::Malformed)?)
            }
            Some(_) => return Err(IndexerError::Malformed),
            None => ended = true,
        }
    }
    if topics.len() > MAX_TOPICS || topics.get(1) != Some(&question.owner) {
        return Err(IndexerError::Malformed);
    }
    let block_number = quantity(&raw.block_number)?;
    if block_number < from_block || block_number > question.to_block {
        return Err(IndexerError::Malformed);
    }
    let Some(&topic0) = topics.first() else {
        return Err(IndexerError::Malformed);
    };
    if !question.wants(topic0, address) {
        return Ok((block_number, None));
    }
    let data = hex::decode(&raw.data).map_err(|_| IndexerError::Malformed)?;
    if data.len() > MAX_DATA_BYTES {
        return Err(IndexerError::Malformed);
    }
    let log = ChainLog {
        address,
        topics,
        data: Bytes::from(data),
        block_number,
        tx_hash: raw
            .transaction_hash
            .parse()
            .map_err(|_| IndexerError::Malformed)?,
        log_index: quantity(&raw.log_index)?,
    };
    Ok((block_number, Some(log)))
}

/// A `0x` quantity. Explorers write a zero index as a bare `0x`.
fn quantity(text: &str) -> Result<u64, IndexerError> {
    let digits = text.strip_prefix("0x").ok_or(IndexerError::Malformed)?;
    if digits.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(digits, 16).map_err(|_| IndexerError::Malformed)
}

#[cfg(test)]
mod tests {
    #![allow(
        clippy::unwrap_used,
        clippy::indexing_slicing,
        reason = "a failed setup should fail the test"
    )]

    use std::collections::VecDeque;
    use std::sync::Mutex as StdMutex;

    use alloy_primitives::{address, keccak256};
    use serde_json::json;

    use super::*;

    const OWNER: Address = address!("1111111111111111111111111111111111111111");
    const TOKEN: Address = address!("2222222222222222222222222222222222222222");
    const SECRET: &str = "SECRETKEY123";

    fn topic0() -> B256 {
        keccak256(b"Approval(address,address,uint256)")
    }

    fn filter(from_block: u64, to_block: u64) -> LogFilter {
        LogFilter {
            from_block,
            to_block,
            addresses: Vec::new(),
            topic0: vec![topic0()],
            topic1: Some(OWNER.into_word()),
        }
    }

    fn row(block: u64, index: u64) -> Value {
        json!({
            "address": format!("{TOKEN:#x}"),
            "topics": [
                format!("{:#x}", topic0()),
                format!("{:#x}", OWNER.into_word()),
                format!("{:#x}", Address::repeat_byte(3).into_word()),
                null,
            ],
            "data": format!("0x{}", "00".repeat(31) + "05"),
            "blockNumber": format!("{block:#x}"),
            "logIndex": if index == 0 { "0x".to_owned() } else { format!("{index:#x}") },
            "transactionHash": format!("{:#x}", B256::repeat_byte(u8::try_from(block).unwrap())),
            "timeStamp": "0x1",
        })
    }

    fn ok(rows: &[Value]) -> Vec<u8> {
        json!({ "status": "1", "message": "OK", "result": rows })
            .to_string()
            .into_bytes()
    }

    fn rate_limited() -> Vec<u8> {
        json!({ "status": "0", "message": "NOTOK", "result": "Max calls per sec rate limit reached (3/sec)" })
            .to_string()
            .into_bytes()
    }

    #[derive(Default)]
    struct Script {
        answers: StdMutex<VecDeque<Result<Vec<u8>, IndexerError>>>,
        urls: StdMutex<Vec<Url>>,
    }

    impl Script {
        fn new(answers: Vec<Result<Vec<u8>, IndexerError>>) -> Arc<Self> {
            Arc::new(Self {
                answers: StdMutex::new(answers.into()),
                urls: StdMutex::default(),
            })
        }

        fn urls(&self) -> Vec<Url> {
            self.urls.lock().unwrap().clone()
        }
    }

    impl Transport for Arc<Script> {
        fn get(&self, url: Url) -> BoxFuture<'_, Result<Vec<u8>, IndexerError>> {
            self.urls.lock().unwrap().push(url);
            let next = self.answers.lock().unwrap().pop_front();
            Box::pin(async move { next.unwrap_or(Err(IndexerError::Unavailable(Cause::Timeout))) })
        }
    }

    fn limits(patience: Duration, max_logs: usize) -> Limits {
        Limits {
            deadline: Instant::now() + patience,
            max_logs,
        }
    }

    /// A read with a generous deadline and no practical log limit.
    trait Read {
        fn read(
            &self,
            chain_id: u64,
            filters: Vec<LogFilter>,
        ) -> BoxFuture<'_, Result<Vec<ChainLog>, IndexerError>>;
    }

    impl Read for ExplorerIndexer {
        fn read(
            &self,
            chain_id: u64,
            filters: Vec<LogFilter>,
        ) -> BoxFuture<'_, Result<Vec<ChainLog>, IndexerError>> {
            self.logs(chain_id, filters, limits(Duration::from_secs(60), 100_000))
        }
    }

    fn indexer(script: &Arc<Script>, key: Option<&str>) -> ExplorerIndexer {
        ExplorerIndexer::with_transport(
            Arc::new(Arc::clone(script)),
            key.map(|key| SecretString::from(key.to_owned())),
        )
    }

    fn param(url: &Url, name: &str) -> Option<String> {
        url.query_pairs()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.into_owned())
    }

    #[tokio::test]
    async fn a_single_page_becomes_logs() {
        let script = Script::new(vec![Ok(ok(&[row(5, 0), row(7, 2)]))]);
        let logs = indexer(&script, Some(SECRET))
            .read(11_155_111, vec![filter(0, 100)])
            .await
            .unwrap();
        assert_eq!(logs.len(), 2);
        assert_eq!((logs[0].block_number, logs[0].log_index), (5, 0));
        assert_eq!((logs[1].block_number, logs[1].log_index), (7, 2));
        assert_eq!(logs[0].address, TOKEN);
        assert_eq!(logs[0].topics.len(), 3, "the null topic is not a topic");
    }

    #[tokio::test]
    async fn the_request_carries_the_question_and_the_key_only_for_etherscan() {
        let script = Script::new(vec![Ok(ok(&[])), Ok(ok(&[]))]);
        let both = indexer(&script, Some(SECRET));
        both.read(421_614, vec![filter(3, 90)]).await.unwrap();
        both.read(84_532, vec![filter(3, 90)]).await.unwrap();
        let urls = script.urls();
        let etherscan = &urls[0];
        assert_eq!(etherscan.scheme(), "https");
        assert_eq!(etherscan.host_str(), Some("api.etherscan.io"));
        assert_eq!(param(etherscan, "chainid").as_deref(), Some("421614"));
        assert_eq!(param(etherscan, "apikey").as_deref(), Some(SECRET));
        assert_eq!(param(etherscan, "fromBlock").as_deref(), Some("3"));
        assert_eq!(param(etherscan, "toBlock").as_deref(), Some("90"));
        assert!(
            param(etherscan, "topic0").is_none() && param(etherscan, "address").is_none(),
            "one call asks for the owner and the events are kept here"
        );
        let owner = format!("{:#x}", OWNER.into_word());
        assert_eq!(param(etherscan, "topic1").as_deref(), Some(owner.as_str()));
        assert_eq!(param(etherscan, "page").as_deref(), Some("1"));
        let blockscout = &urls[1];
        assert_eq!(blockscout.host_str(), Some("base-sepolia.blockscout.com"));
        assert!(param(blockscout, "apikey").is_none() && param(blockscout, "chainid").is_none());
    }

    /// A row of another event of the owner, as an explorer returns it for a topic1-only question.
    fn transfer(block: u64, index: u64) -> Value {
        let mut other = row(block, index);
        other["topics"][0] = json!(format!("{:#x}", B256::repeat_byte(9)));
        other["data"] = json!(format!("0x{}", "00".repeat(MAX_DATA_BYTES + 1)));
        other
    }

    #[tokio::test]
    async fn rows_of_events_nobody_wanted_are_dropped_without_failing_the_read() {
        let script = Script::new(vec![Ok(ok(&[transfer(4, 0), row(5, 0), transfer(6, 1)]))]);
        let logs = indexer(&script, Some(SECRET))
            .read(1, vec![filter(0, 100)])
            .await
            .unwrap();
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].block_number, 5);
        assert_eq!(script.urls().len(), 1);
    }

    #[tokio::test]
    async fn several_filters_are_one_question_and_each_keeps_its_own_events() {
        let permit2_topic = B256::repeat_byte(4);
        let mut token_event = filter(0, 100);
        token_event.topic0 = vec![topic0(), B256::repeat_byte(5)];
        let mut permit2 = filter(0, 100);
        permit2.topic0 = vec![permit2_topic];
        permit2.addresses = vec![Address::repeat_byte(7)];
        let from_permit2 = |address: Address, block| {
            let mut log = row(block, 0);
            log["topics"][0] = json!(format!("{permit2_topic:#x}"));
            log["address"] = json!(format!("{address:#x}"));
            log
        };
        let script = Script::new(vec![Ok(ok(&[
            row(5, 0),
            from_permit2(Address::repeat_byte(7), 6),
            // Permit2's event signature from another contract is not Permit2's event.
            from_permit2(TOKEN, 7),
        ]))]);
        let logs = indexer(&script, Some(SECRET))
            .read(1, vec![token_event, permit2])
            .await
            .unwrap();
        let seen: Vec<_> = logs.iter().map(|log| log.block_number).collect();
        assert_eq!(seen, [5, 6]);
        assert_eq!(script.urls().len(), 1, "one call for every event");
    }

    #[tokio::test]
    async fn full_pages_move_the_start_forward_and_overlap_is_dropped() {
        // Page size 2: each full page ends in a block the next page reads again.
        let script = Script::new(vec![
            Ok(ok(&[row(5, 0), row(7, 1)])),
            Ok(ok(&[row(7, 1), row(8, 0)])),
            Ok(ok(&[row(8, 0), row(9, 0)])),
            Ok(ok(&[row(9, 0)])),
        ]);
        let logs = indexer(&script, Some(SECRET))
            .with_page_size(2)
            .read(1, vec![filter(0, 100)])
            .await
            .unwrap();
        let seen: Vec<_> = logs.iter().map(|l| (l.block_number, l.log_index)).collect();
        assert_eq!(seen, [(5, 0), (7, 1), (8, 0), (9, 0)]);
        let starts: Vec<_> = script
            .urls()
            .iter()
            .map(|u| param(u, "fromBlock").unwrap())
            .collect();
        assert_eq!(starts, ["0", "7", "8", "9"]);
        assert!(
            script
                .urls()
                .iter()
                .all(|u| param(u, "page").as_deref() == Some("1")),
            "deep paging past the 10,000 window is never used"
        );
    }

    #[tokio::test]
    async fn a_full_page_inside_one_block_is_unavailable_not_truncated() {
        let script = Script::new(vec![Ok(ok(&[row(7, 0), row(7, 1)]))]);
        let error = indexer(&script, Some(SECRET))
            .with_page_size(2)
            .read(1, vec![filter(7, 100)])
            .await
            .unwrap_err();
        assert_eq!(
            error,
            IndexerError::Unavailable(Cause::PageFilledByOneBlock)
        );
    }

    #[tokio::test]
    async fn no_records_is_an_empty_history() {
        for message in ["No logs found", "No records found"] {
            let body = json!({ "status": "0", "message": message, "result": [] })
                .to_string()
                .into_bytes();
            let script = Script::new(vec![Ok(body)]);
            let logs = indexer(&script, Some(SECRET))
                .read(84_532, vec![filter(0, 100)])
                .await
                .unwrap();
            assert!(logs.is_empty(), "{message}");
        }
    }

    #[tokio::test]
    async fn an_unexplained_status_zero_is_not_an_empty_history() {
        let body = json!({ "status": "0", "message": "NOTOK", "result": [] })
            .to_string()
            .into_bytes();
        let script = Script::new(vec![Ok(body)]);
        let error = indexer(&script, Some(SECRET))
            .read(1, vec![filter(0, 100)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Unavailable(Cause::Unexplained));
    }

    #[tokio::test(start_paused = true)]
    async fn a_per_query_error_does_not_open_the_breaker() {
        for text in [
            "Query Timeout occured. Please select a smaller result dataset",
            "Result window is too large",
        ] {
            let body = json!({ "status": "0", "message": "NOTOK", "result": text })
                .to_string()
                .into_bytes();
            let script = Script::new(vec![Ok(body)]);
            let explorer = indexer(&script, Some(SECRET));
            let error = explorer.read(1, vec![filter(0, 100)]).await.unwrap_err();
            assert_eq!(
                error,
                IndexerError::Unavailable(Cause::QueryRefused),
                "{text}"
            );
            assert!(explorer.covers(1), "{text}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_key_level_refusal_opens_the_breaker() {
        for (text, expected) in [
            ("Invalid API Key", IndexerError::Rejected),
            (
                "Missing/Invalid API Key, rate limit of 1/5sec applied",
                IndexerError::Rejected,
            ),
            (
                "Max daily rate limit reached. 100000 (100%) of day limit",
                IndexerError::RateLimited,
            ),
            (
                "Max calls per sec rate limit reached (3/sec)",
                IndexerError::RateLimited,
            ),
        ] {
            let body = json!({ "status": "0", "message": "NOTOK", "result": text })
                .to_string()
                .into_bytes();
            let script = Script::new(vec![Ok(body.clone()), Ok(body.clone()), Ok(body)]);
            let explorer = indexer(&script, Some(SECRET));
            let error = explorer.read(1, vec![filter(0, 100)]).await.unwrap_err();
            assert_eq!(error, expected, "{text}");
            assert!(!explorer.covers(1), "{text}");
        }
    }

    #[tokio::test]
    async fn logs_that_do_not_fit_the_question_fail_the_whole_read() {
        let mut wrong_owner = row(5, 0);
        wrong_owner["topics"][1] = json!(format!("{:#x}", Address::repeat_byte(9).into_word()));
        let mut below_range = row(5, 0);
        below_range["blockNumber"] = json!("0x1");
        let mut above_range = row(5, 0);
        above_range["blockNumber"] = json!("0x65");
        let mut bad_hex = row(5, 0);
        bad_hex["data"] = json!("0xzz");
        let mut huge_data = row(5, 0);
        huge_data["data"] = json!(format!("0x{}", "00".repeat(MAX_DATA_BYTES + 1)));
        let mut gap_in_topics = row(5, 0);
        gap_in_topics["topics"][2] = json!(null);
        gap_in_topics["topics"][3] = json!(format!("{:#x}", B256::ZERO));
        let mut no_prefix = row(5, 0);
        no_prefix["blockNumber"] = json!("5");
        let mut short_hash = row(5, 0);
        short_hash["transactionHash"] = json!("0x12");
        let cases = [
            vec![wrong_owner],
            vec![below_range],
            vec![above_range],
            vec![bad_hex],
            vec![huge_data],
            vec![gap_in_topics],
            vec![no_prefix],
            vec![short_hash],
            vec![row(9, 0), row(6, 0)],
            vec![json!({ "address": "0x1" })],
        ];
        for (n, rows) in cases.iter().enumerate() {
            let script = Script::new(vec![Ok(ok(rows))]);
            let error = indexer(&script, Some(SECRET))
                .read(1, vec![filter(2, 100)])
                .await
                .unwrap_err();
            assert_eq!(error, IndexerError::Malformed, "case {n}");
        }
        let script = Script::new(vec![Ok(b"<html>".to_vec())]);
        let error = indexer(&script, Some(SECRET))
            .read(1, vec![filter(0, 1)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Malformed);
    }

    #[test]
    fn a_response_over_the_cap_is_refused() {
        let mut body = vec![0_u8; MAX_RESPONSE_BYTES - 1];
        assert_eq!(append_capped(&mut body, &[1]), Ok(()));
        assert_eq!(append_capped(&mut body, &[1]), Err(IndexerError::Malformed));
    }

    #[tokio::test(start_paused = true)]
    async fn a_rate_limit_answer_is_retried_after_a_back_off() {
        let script = Script::new(vec![Ok(rate_limited()), Ok(ok(&[row(5, 0)]))]);
        let started = Instant::now();
        let logs = indexer(&script, Some(SECRET))
            .read(1, vec![filter(0, 100)])
            .await
            .unwrap();
        assert_eq!(logs.len(), 1);
        assert!(started.elapsed() >= RATE_LIMIT_BACKOFF);
        assert_eq!(script.urls().len(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn a_rate_limit_that_never_clears_gives_up() {
        let script = Script::new(vec![
            Ok(rate_limited()),
            Ok(rate_limited()),
            Ok(rate_limited()),
            Ok(ok(&[])),
        ]);
        let error = indexer(&script, Some(SECRET))
            .read(1, vec![filter(0, 100)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::RateLimited);
        assert_eq!(script.urls().len(), 3, "attempts are bounded");
    }

    #[tokio::test(start_paused = true)]
    async fn transport_failures_are_unavailable() {
        for failure in [
            IndexerError::Unavailable(Cause::Timeout),
            IndexerError::RateLimited,
            IndexerError::Malformed,
        ] {
            let script = Script::new(vec![Err(failure); 3]);
            let error = indexer(&script, Some(SECRET))
                .read(1, vec![filter(0, 100)])
                .await
                .unwrap_err();
            assert_eq!(error, failure);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn etherscan_calls_share_one_three_per_second_budget() {
        // Four full pages, each a call.
        let script = Script::new(vec![
            Ok(ok(&[row(1, 0), row(2, 0)])),
            Ok(ok(&[row(2, 0), row(3, 0)])),
            Ok(ok(&[row(3, 0), row(4, 0)])),
            Ok(ok(&[row(4, 0)])),
        ]);
        let started = Instant::now();
        indexer(&script, Some(SECRET))
            .with_page_size(2)
            .read(1, vec![filter(0, 9)])
            .await
            .unwrap();
        assert!(started.elapsed() >= ETHERSCAN_SPACING * 3);
        assert!(started.elapsed() < ETHERSCAN_SPACING * 4);
    }

    #[test]
    fn coverage_follows_the_table_and_the_key() {
        let script = Script::new(Vec::new());
        let without = indexer(&script, None);
        let with = indexer(&script, Some(SECRET));
        for chain in [11_155_111, 421_614, 80_002, 1, 42_161, 137] {
            assert!(!without.covers(chain) && with.covers(chain), "{chain}");
        }
        for chain in [84_532, 11_155_420, 8_453, 10] {
            assert!(without.covers(chain) && with.covers(chain), "{chain}");
        }
        assert!(!with.covers(5));
    }

    #[test]
    fn every_endpoint_is_https_and_parses() {
        for chain in crate::chain::SUPPORTED_CHAINS {
            let found = endpoint(chain).unwrap();
            let url = Url::parse(found.base).unwrap();
            assert_eq!(url.scheme(), "https", "{chain}");
            assert!(url.query().is_none());
        }
    }

    #[tokio::test]
    async fn a_chain_without_an_indexer_is_unsupported() {
        let script = Script::new(Vec::new());
        let error = indexer(&script, None)
            .read(11_155_111, vec![filter(0, 1)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Unsupported);
        assert!(script.urls().is_empty());
    }

    #[tokio::test]
    async fn filters_that_are_not_one_question_for_one_owner_are_refused() {
        let script = Script::new(Vec::new());
        let mut no_owner = filter(0, 1);
        no_owner.topic1 = None;
        let mut no_event = filter(0, 1);
        no_event.topic0.clear();
        let mut other_owner = filter(0, 1);
        other_owner.topic1 = Some(Address::repeat_byte(8).into_word());
        let mut other_range = filter(0, 2);
        other_range.from_block = 1;
        let cases = [
            vec![no_owner],
            vec![no_event],
            vec![filter(0, 1), other_owner],
            vec![filter(0, 1), other_range],
            Vec::new(),
        ];
        for bad in cases {
            let error = indexer(&script, Some(SECRET))
                .read(1, bad)
                .await
                .unwrap_err();
            assert_eq!(error, IndexerError::Rejected);
        }
        assert!(script.urls().is_empty());
    }

    #[tokio::test(start_paused = true)]
    async fn the_key_is_in_the_url_only() {
        let script = Script::new(vec![Err(IndexerError::Unavailable(Cause::Timeout)); 3]);
        let explorer = indexer(&script, Some(SECRET));
        assert!(!format!("{explorer:?}").contains(SECRET));
        let error = explorer.read(1, vec![filter(0, 1)]).await.unwrap_err();
        assert!(!format!("{error:?} {error}").contains(SECRET));
        let mut rejected = vec![Ok(
            json!({"status": "0", "message": SECRET, "result": SECRET})
                .to_string()
                .into_bytes(),
        )];
        rejected.extend(vec![Err(IndexerError::Unavailable(Cause::Timeout)); 2]);
        let script = Script::new(rejected);
        let error = indexer(&script, Some(SECRET))
            .read(1, vec![filter(0, 1)])
            .await
            .unwrap_err();
        assert!(
            !format!("{error:?} {error}").contains(SECRET),
            "explorer text is never kept"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn the_gate_reserves_nothing_beyond_the_callers_deadline() {
        let gate = Arc::new(Gate::new(ETHERSCAN_SPACING));
        let started = Instant::now();
        let deadline = started + Duration::from_secs(1);
        let mut waits = Vec::new();
        for _ in 0..200 {
            let gate = Arc::clone(&gate);
            waits.push(tokio::spawn(async move { gate.wait(deadline).await }));
        }
        let mut served = 0;
        for wait in waits {
            if wait.await.unwrap().is_ok() {
                served += 1;
            }
        }
        assert_eq!(served, 3, "slots at 0, 350 and 700 ms fit in one second");
        let next = *gate.next.lock().await;
        assert!(
            next <= deadline + ETHERSCAN_SPACING,
            "a flood does not push the gate past the deadline"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_call_that_cannot_be_served_in_time_is_not_sent() {
        let script = Script::new(vec![
            Ok(ok(&[row(1, 0), row(2, 0)])),
            Ok(ok(&[row(2, 0), row(3, 0)])),
            Ok(ok(&[row(3, 0), row(4, 0)])),
            Ok(ok(&[])),
        ]);
        let explorer = indexer(&script, Some(SECRET)).with_page_size(2);
        // Pages need slots at 0, 350, 700 and 1,050 ms; the caller waits 500.
        let error = explorer
            .logs(
                1,
                vec![filter(0, 9)],
                limits(Duration::from_millis(500), 100),
            )
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Unavailable(Cause::GateDeadline));
        assert!(script.urls().len() < 4);
    }

    /// Answers never, so callers stay inside the indexer.
    struct Stalled;

    impl Transport for Stalled {
        fn get(&self, _: Url) -> BoxFuture<'_, Result<Vec<u8>, IndexerError>> {
            Box::pin(std::future::pending())
        }
    }

    #[tokio::test(start_paused = true)]
    async fn callers_past_the_cap_wait_their_turn_until_their_deadline() {
        let explorer = Arc::new(ExplorerIndexer::with_transport(Arc::new(Stalled), None));
        let mut busy = Vec::new();
        for _ in 0..MAX_CONCURRENT_CALLERS {
            let explorer = Arc::clone(&explorer);
            busy.push(tokio::spawn(async move {
                explorer
                    .logs(
                        84_532,
                        vec![filter(0, 9)],
                        limits(Duration::from_secs(60), 10),
                    )
                    .await
            }));
        }
        tokio::task::yield_now().await;
        let started = Instant::now();
        let error = explorer
            .logs(
                84_532,
                vec![filter(0, 9)],
                limits(Duration::from_secs(2), 10),
            )
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Unavailable(Cause::PermitWait));
        assert!(started.elapsed() >= Duration::from_secs(2));
        let error = explorer
            .indexed_height(84_532, Instant::now() + Duration::from_secs(1))
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Unavailable(Cause::PermitWait));
        for task in busy {
            task.abort();
        }
        // The permits come back with the dropped callers.
        tokio::task::yield_now().await;
        assert!(explorer.callers.try_acquire().is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn a_chain_is_skipped_for_a_while_after_a_rate_limit_or_a_refusal() {
        for refusal in [IndexerError::RateLimited, IndexerError::Rejected] {
            let script = Script::new(vec![Err(refusal); 4]);
            let explorer = indexer(&script, None);
            assert!(explorer.covers(84_532) && explorer.covers(11_155_420));
            explorer.read(84_532, vec![filter(0, 9)]).await.unwrap_err();
            assert!(!explorer.covers(84_532), "{refusal:?}");
            assert!(explorer.covers(11_155_420), "other chains carry on");
            let calls = script.urls().len();
            let error = explorer.read(84_532, vec![filter(0, 9)]).await.unwrap_err();
            assert_eq!(error, IndexerError::Unavailable(Cause::ChainSkipped));
            assert_eq!(script.urls().len(), calls, "a skipped chain is not asked");
            tokio::time::advance(BREAKER_COOLDOWN + Duration::from_secs(1)).await;
            assert!(explorer.covers(84_532), "{refusal:?}");
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_timeout_does_not_open_the_breaker() {
        let script = Script::new(vec![Err(IndexerError::Unavailable(Cause::Timeout)); 3]);
        let explorer = indexer(&script, None);
        explorer.read(84_532, vec![filter(0, 9)]).await.unwrap_err();
        assert!(explorer.covers(84_532));
    }

    #[tokio::test(start_paused = true)]
    async fn blockscouts_rate_limit_is_not_retried() {
        let script = Script::new(vec![Err(IndexerError::RateLimited), Ok(ok(&[]))]);
        let error = indexer(&script, None)
            .read(84_532, vec![filter(0, 9)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::RateLimited);
        assert_eq!(
            script.urls().len(),
            1,
            "its window lasts minutes, not seconds"
        );
    }

    #[tokio::test]
    async fn more_logs_than_the_limit_stop_the_read_before_the_next_page() {
        let script = Script::new(vec![
            Ok(ok(&[row(5, 0), row(6, 0)])),
            Ok(ok(&[row(6, 0), row(7, 0)])),
            Ok(ok(&[row(7, 0), row(8, 0)])),
            Ok(ok(&[])),
        ]);
        let error = indexer(&script, Some(SECRET))
            .with_page_size(2)
            .logs(1, vec![filter(0, 100)], limits(Duration::from_secs(60), 2))
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Malformed);
        assert_eq!(script.urls().len(), 2, "no page is read after the limit");
    }

    #[tokio::test]
    async fn dropped_rows_do_not_count_against_the_log_limit() {
        let script = Script::new(vec![Ok(ok(&[
            transfer(5, 0),
            transfer(5, 1),
            transfer(6, 0),
            row(7, 0),
        ]))]);
        let logs = indexer(&script, Some(SECRET))
            .logs(1, vec![filter(0, 100)], limits(Duration::from_secs(60), 1))
            .await
            .unwrap();
        assert_eq!(logs.len(), 1);
    }

    #[tokio::test]
    async fn an_owner_with_too_many_pages_of_other_events_goes_to_the_rpc() {
        // Every page is full and moves on by one block, so only the page cap ends the read.
        let answers = (1..=MAX_PAGES as u64 + 1)
            .map(|block| Ok(ok(&[transfer(block, 0), transfer(block + 1, 0)])))
            .collect();
        let script = Script::new(answers);
        let error = indexer(&script, Some(SECRET))
            .with_page_size(2)
            .read(1, vec![filter(0, 1_000)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Unavailable(Cause::TooManyPages));
        assert_eq!(script.urls().len(), MAX_PAGES);
    }

    #[tokio::test(start_paused = true)]
    async fn the_indexed_height_is_shared_for_a_short_while() {
        let script = Script::new(vec![
            Ok(tip_body(Provider::Etherscan, "100")),
            Ok(tip_body(Provider::Etherscan, "200")),
        ]);
        let explorer = indexer(&script, Some(SECRET));
        let deadline = Instant::now() + Duration::from_secs(600);
        assert_eq!(explorer.indexed_height(1, deadline).await.unwrap(), 100);
        assert_eq!(explorer.indexed_height(1, deadline).await.unwrap(), 100);
        assert_eq!(
            script.urls().len(),
            1,
            "the second caller reuses the first answer"
        );
        // Another chain has its own height.
        let other = Script::new(vec![Ok(tip_body(Provider::Etherscan, "7"))]);
        let two = indexer(&other, Some(SECRET));
        assert_eq!(two.indexed_height(421_614, deadline).await.unwrap(), 7);
        assert_eq!(
            two.indexed_height(1, deadline).await,
            Err(IndexerError::Unavailable(Cause::Timeout))
        );
        tokio::time::advance(HEIGHT_TTL + Duration::from_secs(1)).await;
        assert_eq!(explorer.indexed_height(1, deadline).await.unwrap(), 200);
        assert_eq!(script.urls().len(), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn a_failed_height_is_not_remembered() {
        let script = Script::new(vec![
            Err(IndexerError::Unavailable(Cause::Timeout)),
            Ok(tip_body(Provider::Etherscan, "100")),
        ]);
        let explorer = indexer(&script, Some(SECRET));
        let deadline = Instant::now() + Duration::from_secs(600);
        explorer.indexed_height(1, deadline).await.unwrap_err();
        assert_eq!(explorer.indexed_height(1, deadline).await.unwrap(), 100);
    }

    #[tokio::test(start_paused = true)]
    async fn a_paused_owner_is_paused_alone_and_only_for_a_minute() {
        let script = Script::new(Vec::new());
        let explorer = indexer(&script, Some(SECRET));
        let other = Address::repeat_byte(9);
        assert!(!explorer.paused(1, OWNER));
        explorer.pause(1, OWNER);
        assert!(explorer.paused(1, OWNER));
        assert!(!explorer.paused(1, other), "another owner is not affected");
        assert!(!explorer.paused(10, OWNER), "another chain is not affected");
        assert!(
            explorer.covers(1),
            "the explorer itself stays on for everyone"
        );
        tokio::time::advance(BUSY_PAUSE + Duration::from_secs(1)).await;
        assert!(!explorer.paused(1, OWNER));
    }

    #[tokio::test(start_paused = true)]
    async fn the_pause_table_is_bounded() {
        let script = Script::new(Vec::new());
        let explorer = indexer(&script, Some(SECRET));
        for n in 0..MAX_BUSY_OWNERS as u64 + 50 {
            let mut bytes = [0_u8; 20];
            bytes[12..].copy_from_slice(&n.to_be_bytes());
            explorer.pause(1, Address::from(bytes));
        }
        assert_eq!(explorer.busy.until.lock().unwrap().len(), MAX_BUSY_OWNERS);
        // Expired entries make room again.
        tokio::time::advance(BUSY_PAUSE + Duration::from_secs(1)).await;
        explorer.pause(1, OWNER);
        assert!(explorer.paused(1, OWNER));
        assert_eq!(explorer.busy.until.lock().unwrap().len(), 1);
    }

    #[test]
    fn only_waiting_counts_as_contention() {
        for cause in [Cause::GateDeadline, Cause::PermitWait, Cause::Deadline] {
            assert!(IndexerError::Unavailable(cause).is_contention(), "{cause}");
        }
        for cause in [
            Cause::Timeout,
            Cause::Connect,
            Cause::HttpStatus(5),
            Cause::PageFilledByOneBlock,
            Cause::TooManyPages,
            Cause::QueryRefused,
            Cause::Unexplained,
            Cause::ChainSkipped,
        ] {
            assert!(!IndexerError::Unavailable(cause).is_contention(), "{cause}");
        }
        for error in [
            IndexerError::RateLimited,
            IndexerError::Malformed,
            IndexerError::Rejected,
        ] {
            assert!(!error.is_contention());
        }
    }

    #[test]
    fn the_reason_reaches_the_log_line_without_a_url_or_an_address() {
        let text = IndexerError::Unavailable(Cause::HttpStatus(5)).to_string();
        assert_eq!(
            text,
            "the indexer could not be reached in time (HTTP status 5xx)"
        );
        for cause in [
            Cause::GateDeadline,
            Cause::PermitWait,
            Cause::PageFilledByOneBlock,
        ] {
            let text = IndexerError::Unavailable(cause).to_string();
            assert!(!text.contains("http") && !text.contains("0x"), "{text}");
        }
    }

    fn tip_body(provider: Provider, height: &str) -> Vec<u8> {
        match provider {
            Provider::Blockscout => json!({ "jsonrpc": "2.0", "id": 1, "result": height }),
            Provider::Etherscan => json!({ "status": "1", "message": "OK", "result": height }),
        }
        .to_string()
        .into_bytes()
    }

    #[tokio::test]
    async fn the_indexed_height_is_read_from_each_provider_in_its_own_format() {
        let deadline = Instant::now() + Duration::from_secs(60);
        let script = Script::new(vec![Ok(tip_body(Provider::Blockscout, "0x47743bf"))]);
        let height = indexer(&script, None)
            .indexed_height(84_532, deadline)
            .await
            .unwrap();
        assert_eq!(height, 0x0477_43bf);
        let url = &script.urls()[0];
        assert_eq!(url.host_str(), Some("base-sepolia.blockscout.com"));
        assert_eq!(param(url, "module").as_deref(), Some("block"));
        assert_eq!(param(url, "action").as_deref(), Some("eth_block_number"));

        let script = Script::new(vec![Ok(tip_body(Provider::Etherscan, "123456"))]);
        let height = indexer(&script, Some(SECRET))
            .indexed_height(421_614, deadline)
            .await
            .unwrap();
        assert_eq!(height, 123_456);
        let url = &script.urls()[0];
        assert_eq!(param(url, "chainid").as_deref(), Some("421614"));
        assert_eq!(param(url, "action").as_deref(), Some("getblocknobytime"));
        assert_eq!(param(url, "closest").as_deref(), Some("before"));
        assert_eq!(param(url, "apikey").as_deref(), Some(SECRET));
        assert!(param(url, "timestamp").unwrap().parse::<u64>().unwrap() > 1_700_000_000);
    }

    #[test]
    fn an_answer_that_is_not_a_height_is_refused() {
        for body in [
            json!({ "result": "latest" }),
            json!({ "result": 5 }),
            json!({ "result": null }),
            json!({}),
        ] {
            let body = body.to_string().into_bytes();
            assert_eq!(
                parse_tip(&body, Provider::Blockscout),
                Err(IndexerError::Malformed)
            );
        }
        let error =
            json!({ "status": "0", "message": "NOTOK", "result": "Error! Invalid API Key" });
        assert_eq!(
            parse_tip(error.to_string().as_bytes(), Provider::Etherscan),
            Err(IndexerError::Rejected)
        );
        let decimal_as_hex = tip_body(Provider::Etherscan, "0x10");
        assert_eq!(
            parse_tip(&decimal_as_hex, Provider::Etherscan),
            Err(IndexerError::Malformed)
        );
        assert_eq!(
            parse_tip(b"<html>", Provider::Etherscan),
            Err(IndexerError::Malformed)
        );
    }

    #[test]
    fn the_table_holds_only_final_hosts() {
        // The explorer's own host for OP Sepolia is a redirect to this one, and redirects are
        // never followed.
        let found = endpoint(11_155_420).unwrap();
        assert_eq!(
            Url::parse(found.base).unwrap().host_str(),
            Some("testnet-explorer.optimism.io")
        );
    }
}

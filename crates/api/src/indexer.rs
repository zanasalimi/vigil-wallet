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
//! The API key is a secret: it appears in the request URL only, errors carry no text from the
//! HTTP stack, and nothing here logs a URL.

use std::collections::BTreeMap;
use std::fmt;
use std::sync::Arc;
use std::time::Duration;

use alloy_primitives::{Address, B256, Bytes, hex};
use alloy_transport_http::reqwest::{Client, StatusCode, redirect};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use serde_json::Value;
use tokio::sync::Mutex;
use tokio::time::Instant;
use url::Url;

use crate::chain::{BoxFuture, ChainLog, LogFilter};
use crate::concurrent::join_all;

/// Logs per explorer page. Etherscan caps `page * offset` at 10,000, so deep paging is never
/// used: a full page moves `fromBlock` forward instead.
const PAGE_SIZE: usize = 1_000;
/// Bound on pages for one filter, so an explorer that keeps answering full pages cannot hold a
/// request open.
const MAX_PAGES: usize = 64;
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
/// More event data than any event the scan reads carries.
const MAX_DATA_BYTES: usize = 1_024;
const MAX_TOPICS: usize = 4;
const CALL_TIMEOUT: Duration = Duration::from_secs(4);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
/// Etherscan's free plan allows three calls a second for the whole key.
const ETHERSCAN_SPACING: Duration = Duration::from_millis(350);
const RATE_LIMIT_ATTEMPTS: u32 = 3;
const RATE_LIMIT_BACKOFF: Duration = Duration::from_secs(1);

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum IndexerError {
    #[error("no log indexer serves this chain")]
    Unsupported,
    #[error("the indexer could not be reached in time")]
    Unavailable,
    #[error("the indexer is rate limiting")]
    RateLimited,
    #[error("the indexer returned data that does not fit the question")]
    Malformed,
    #[error("the indexer refused the request")]
    Rejected,
}

/// Where the history of one owner can be read faster than from an RPC.
pub trait LogIndexer: Send + Sync {
    /// Whether the chain has an indexer in this configuration.
    fn covers(&self, chain_id: u64) -> bool;

    /// The logs matching any of `filters`, each of which names one event (`topic0`), at most
    /// one emitter and the owner (`topic1`). Logs come back deduplicated, in no set order.
    fn logs(
        &self,
        chain_id: u64,
        filters: Vec<LogFilter>,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, IndexerError>>;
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
            .map_err(|_| IndexerError::Unavailable)?;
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
            let mut response = self
                .http
                .get(url)
                .send()
                .await
                .map_err(|_| IndexerError::Unavailable)?;
            match response.status() {
                status if status.is_success() => {}
                StatusCode::TOO_MANY_REQUESTS => return Err(IndexerError::RateLimited),
                _ => return Err(IndexerError::Unavailable),
            }
            let mut body = Vec::new();
            while let Some(chunk) = response
                .chunk()
                .await
                .map_err(|_| IndexerError::Unavailable)?
            {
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

    async fn wait(&self) {
        let slot = {
            let mut next = self.next.lock().await;
            let slot = (*next).max(Instant::now());
            *next = slot + self.spacing;
            slot
        };
        tokio::time::sleep_until(slot).await;
    }

    async fn back_off(&self, delay: Duration) {
        let mut next = self.next.lock().await;
        *next = (*next).max(Instant::now() + delay);
    }
}

pub struct ExplorerIndexer {
    transport: Arc<dyn Transport>,
    key: Option<SecretString>,
    etherscan: Gate,
    blockscout: Gate,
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

    fn url(
        &self,
        endpoint: Endpoint,
        chain_id: u64,
        filter: &Question,
        from_block: u64,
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
                .append_pair("toBlock", &filter.to_block.to_string())
                .append_pair("topic0", &format!("{:#x}", filter.topic0))
                .append_pair("topic1", &format!("{:#x}", filter.owner))
                .append_pair("topic0_1_opr", "and");
            if let Some(emitter) = filter.emitter {
                query.append_pair("address", &format!("{emitter:#x}"));
            }
            query
                .append_pair("page", "1")
                .append_pair("offset", &self.page_size.to_string());
            if endpoint.provider == Provider::Etherscan
                && let Some(key) = &self.key
            {
                query.append_pair("apikey", key.expose_secret());
            }
        }
        Ok(url)
    }

    /// One page, retried with a back-off while the explorer says it is rate limiting.
    async fn page(
        &self,
        endpoint: Endpoint,
        chain_id: u64,
        question: &Question,
        from_block: u64,
    ) -> Result<Vec<ChainLog>, IndexerError> {
        let gate = self.gate(endpoint.provider);
        let mut delay = RATE_LIMIT_BACKOFF;
        let mut attempt = 1;
        loop {
            gate.wait().await;
            let url = self.url(endpoint, chain_id, question, from_block)?;
            let outcome = match self.transport.get(url).await {
                Ok(body) => parse(&body, question, from_block),
                Err(error) => Err(error),
            };
            match outcome {
                Err(IndexerError::RateLimited) if attempt < RATE_LIMIT_ATTEMPTS => {
                    gate.back_off(delay).await;
                    delay = delay.saturating_mul(2);
                    attempt += 1;
                }
                other => return other,
            }
        }
    }

    /// Every log of one question, a page at a time.
    async fn collect(
        &self,
        endpoint: Endpoint,
        chain_id: u64,
        question: Question,
        from_block: u64,
    ) -> Result<Vec<ChainLog>, IndexerError> {
        let mut found: BTreeMap<(u64, u64, B256), ChainLog> = BTreeMap::new();
        let mut from = from_block;
        for _ in 0..MAX_PAGES {
            if from > question.to_block {
                return Ok(found.into_values().collect());
            }
            let page = self.page(endpoint, chain_id, &question, from).await?;
            let full = page.len() >= self.page_size;
            let last = page.last().map(|log| log.block_number);
            for log in page {
                found.insert((log.block_number, log.log_index, log.tx_hash), log);
            }
            match (full, last) {
                (true, Some(last)) if last > from => {
                    // The last block may hold more logs than the page did, so it is read
                    // again; the map drops the ones already seen.
                    from = last;
                }
                // A full page that never leaves one block cannot be read to the end.
                (true, _) => return Err(IndexerError::Unavailable),
                (false, _) => return Ok(found.into_values().collect()),
            }
        }
        Err(IndexerError::Unavailable)
    }
}

impl LogIndexer for ExplorerIndexer {
    fn covers(&self, chain_id: u64) -> bool {
        self.endpoint_for(chain_id).is_some()
    }

    fn logs(
        &self,
        chain_id: u64,
        filters: Vec<LogFilter>,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, IndexerError>> {
        Box::pin(async move {
            let endpoint = self
                .endpoint_for(chain_id)
                .ok_or(IndexerError::Unsupported)?;
            let mut jobs: Vec<BoxFuture<'_, Result<Vec<ChainLog>, IndexerError>>> = Vec::new();
            for filter in filters {
                let question = Question::from_filter(&filter)?;
                let from_block = filter.from_block;
                jobs.push(Box::pin(
                    self.collect(endpoint, chain_id, question, from_block),
                ));
            }
            let mut all: BTreeMap<(u64, u64, B256), ChainLog> = BTreeMap::new();
            for result in join_all(jobs).await {
                for log in result? {
                    all.insert((log.block_number, log.log_index, log.tx_hash), log);
                }
            }
            Ok(all.into_values().collect())
        })
    }
}

/// What one explorer query asks, and so what every log it returns must be.
#[derive(Debug, Clone, Copy)]
struct Question {
    topic0: B256,
    owner: B256,
    emitter: Option<Address>,
    to_block: u64,
}

impl Question {
    fn from_filter(filter: &LogFilter) -> Result<Self, IndexerError> {
        match (
            filter.topic0.as_slice(),
            filter.topic1,
            filter.addresses.as_slice(),
        ) {
            ([topic0], Some(owner), []) => Ok(Self {
                topic0: *topic0,
                owner,
                emitter: None,
                to_block: filter.to_block,
            }),
            ([topic0], Some(owner), [emitter]) => Ok(Self {
                topic0: *topic0,
                owner,
                emitter: Some(*emitter),
                to_block: filter.to_block,
            }),
            _ => Err(IndexerError::Rejected),
        }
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

/// An explorer's answer as logs, each checked against the question.
fn parse(body: &[u8], question: &Question, from_block: u64) -> Result<Vec<ChainLog>, IndexerError> {
    let envelope: Envelope = serde_json::from_slice(body).map_err(|_| IndexerError::Malformed)?;
    let rows = match envelope.result {
        Value::Array(rows) => rows,
        Value::String(text) if envelope.status != "1" => {
            return Err(if text.to_ascii_lowercase().contains("rate limit") {
                IndexerError::RateLimited
            } else {
                IndexerError::Rejected
            });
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
            Ok(Vec::new())
        } else {
            Err(IndexerError::Rejected)
        };
    }
    let mut logs = Vec::with_capacity(rows.len());
    let mut previous = from_block;
    for row in rows {
        let raw: RawLog = serde_json::from_value(row).map_err(|_| IndexerError::Malformed)?;
        let log = check(raw, question, from_block)?;
        // The page boundary logic reads "the last log" as the highest block.
        if log.block_number < previous {
            return Err(IndexerError::Malformed);
        }
        previous = log.block_number;
        logs.push(log);
    }
    Ok(logs)
}

fn check(raw: RawLog, question: &Question, from_block: u64) -> Result<ChainLog, IndexerError> {
    let address: Address = raw.address.parse().map_err(|_| IndexerError::Malformed)?;
    if question.emitter.is_some_and(|emitter| emitter != address) {
        return Err(IndexerError::Malformed);
    }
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
    if topics.len() > MAX_TOPICS
        || topics.first() != Some(&question.topic0)
        || topics.get(1) != Some(&question.owner)
    {
        return Err(IndexerError::Malformed);
    }
    let block_number = quantity(&raw.block_number)?;
    if block_number < from_block || block_number > question.to_block {
        return Err(IndexerError::Malformed);
    }
    let data = hex::decode(&raw.data).map_err(|_| IndexerError::Malformed)?;
    if data.len() > MAX_DATA_BYTES {
        return Err(IndexerError::Malformed);
    }
    Ok(ChainLog {
        address,
        topics,
        data: Bytes::from(data),
        block_number,
        tx_hash: raw
            .transaction_hash
            .parse()
            .map_err(|_| IndexerError::Malformed)?,
        log_index: quantity(&raw.log_index)?,
    })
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
            Box::pin(async move { next.unwrap_or(Err(IndexerError::Unavailable)) })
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
            .logs(11_155_111, vec![filter(0, 100)])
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
        both.logs(421_614, vec![filter(3, 90)]).await.unwrap();
        both.logs(84_532, vec![filter(3, 90)]).await.unwrap();
        let urls = script.urls();
        let etherscan = &urls[0];
        assert_eq!(etherscan.scheme(), "https");
        assert_eq!(etherscan.host_str(), Some("api.etherscan.io"));
        assert_eq!(param(etherscan, "chainid").as_deref(), Some("421614"));
        assert_eq!(param(etherscan, "apikey").as_deref(), Some(SECRET));
        assert_eq!(param(etherscan, "fromBlock").as_deref(), Some("3"));
        assert_eq!(param(etherscan, "toBlock").as_deref(), Some("90"));
        assert_eq!(param(etherscan, "topic0_1_opr").as_deref(), Some("and"));
        assert_eq!(param(etherscan, "page").as_deref(), Some("1"));
        let blockscout = &urls[1];
        assert_eq!(blockscout.host_str(), Some("base-sepolia.blockscout.com"));
        assert!(param(blockscout, "apikey").is_none() && param(blockscout, "chainid").is_none());
    }

    #[tokio::test]
    async fn a_permit2_question_names_its_emitter() {
        let script = Script::new(vec![Ok(ok(&[]))]);
        let mut permit2 = filter(0, 10);
        permit2.addresses = vec![TOKEN];
        indexer(&script, Some(SECRET))
            .logs(1, vec![permit2])
            .await
            .unwrap();
        let expected = format!("{TOKEN:#x}");
        assert_eq!(
            param(&script.urls()[0], "address").as_deref(),
            Some(expected.as_str())
        );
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
            .logs(1, vec![filter(0, 100)])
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
            .logs(1, vec![filter(7, 100)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Unavailable);
    }

    #[tokio::test]
    async fn no_records_is_an_empty_history() {
        for message in ["No logs found", "No records found"] {
            let body = json!({ "status": "0", "message": message, "result": [] })
                .to_string()
                .into_bytes();
            let script = Script::new(vec![Ok(body)]);
            let logs = indexer(&script, Some(SECRET))
                .logs(84_532, vec![filter(0, 100)])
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
            .logs(1, vec![filter(0, 100)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Rejected);
    }

    #[tokio::test]
    async fn logs_that_do_not_fit_the_question_fail_the_whole_read() {
        let mut wrong_topic = row(5, 0);
        wrong_topic["topics"][0] = json!(format!("{:#x}", B256::repeat_byte(9)));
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
            vec![wrong_topic],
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
                .logs(1, vec![filter(2, 100)])
                .await
                .unwrap_err();
            assert_eq!(error, IndexerError::Malformed, "case {n}");
        }
        let script = Script::new(vec![Ok(b"<html>".to_vec())]);
        let error = indexer(&script, Some(SECRET))
            .logs(1, vec![filter(0, 1)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Malformed);
    }

    #[tokio::test]
    async fn an_emitter_other_than_the_one_asked_for_fails_the_read() {
        let script = Script::new(vec![Ok(ok(&[row(5, 0)]))]);
        let mut permit2 = filter(0, 10);
        permit2.addresses = vec![Address::repeat_byte(7)];
        let error = indexer(&script, Some(SECRET))
            .logs(1, vec![permit2])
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
            .logs(1, vec![filter(0, 100)])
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
            .logs(1, vec![filter(0, 100)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::RateLimited);
        assert_eq!(script.urls().len(), 3, "attempts are bounded");
    }

    #[tokio::test(start_paused = true)]
    async fn transport_failures_are_unavailable() {
        for failure in [
            IndexerError::Unavailable,
            IndexerError::RateLimited,
            IndexerError::Malformed,
        ] {
            let script = Script::new(vec![Err(failure); 3]);
            let error = indexer(&script, Some(SECRET))
                .logs(1, vec![filter(0, 100)])
                .await
                .unwrap_err();
            assert_eq!(error, failure);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn etherscan_calls_share_one_three_per_second_budget() {
        let script = Script::new(vec![Ok(ok(&[])), Ok(ok(&[])), Ok(ok(&[])), Ok(ok(&[]))]);
        let started = Instant::now();
        indexer(&script, Some(SECRET))
            .logs(
                1,
                vec![filter(0, 9), filter(0, 9), filter(0, 9), filter(0, 9)],
            )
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
            .logs(11_155_111, vec![filter(0, 1)])
            .await
            .unwrap_err();
        assert_eq!(error, IndexerError::Unsupported);
        assert!(script.urls().is_empty());
    }

    #[tokio::test]
    async fn a_filter_that_is_not_one_event_for_one_owner_is_refused() {
        let script = Script::new(Vec::new());
        let mut two_events = filter(0, 1);
        two_events.topic0.push(B256::ZERO);
        let mut no_owner = filter(0, 1);
        no_owner.topic1 = None;
        for bad in [two_events, no_owner] {
            let error = indexer(&script, Some(SECRET))
                .logs(1, vec![bad])
                .await
                .unwrap_err();
            assert_eq!(error, IndexerError::Rejected);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn the_key_is_in_the_url_only() {
        let script = Script::new(vec![Err(IndexerError::Unavailable); 3]);
        let explorer = indexer(&script, Some(SECRET));
        assert!(!format!("{explorer:?}").contains(SECRET));
        let error = explorer.logs(1, vec![filter(0, 1)]).await.unwrap_err();
        assert!(!format!("{error:?} {error}").contains(SECRET));
        let mut rejected = vec![Ok(
            json!({"status": "0", "message": SECRET, "result": SECRET})
                .to_string()
                .into_bytes(),
        )];
        rejected.extend(vec![Err(IndexerError::Unavailable); 2]);
        let script = Script::new(rejected);
        let error = indexer(&script, Some(SECRET))
            .logs(1, vec![filter(0, 1)])
            .await
            .unwrap_err();
        assert!(
            !format!("{error:?} {error}").contains(SECRET),
            "explorer text is never kept"
        );
    }
}

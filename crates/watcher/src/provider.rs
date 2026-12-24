//! `ChainSource` over alloy's HTTP provider, with a per-call timeout and bounded retries.

use std::collections::HashMap;
use std::fmt;
use std::future::Future;
use std::time::Duration;

use alloy_json_rpc::ErrorPayload;
use alloy_json_rpc::RpcError;
use alloy_primitives::{Address, B256, Bytes, U64, U256};
use alloy_rpc_client::{ClientBuilder, RpcClient};
use alloy_rpc_types_eth::{BlockNumberOrTag, Filter, Log, TransactionRequest};
use alloy_transport::TransportErrorKind;
use alloy_transport_http::reqwest::{Client, redirect};
use alloy_transport_http::{Http, HttpTransportSettings};
use serde::Deserialize;
use url::Url;

use crate::error::SourceError;
use crate::source::{ChainSource, LogQuery, TxInfo};
use crate::types::{ChainId, RawLog};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// One block of `Transfer` logs on a busy chain runs to tens of megabytes, and a block over
/// the cap can never be scanned, so this only bounds what a broken endpoint can make us hold.
const MAX_RESPONSE_BYTES: usize = 128 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RetryPolicy {
    /// Total tries per call, including the first.
    pub attempts: u32,
    pub base_delay: Duration,
    pub call_timeout: Duration,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            attempts: 3,
            base_delay: Duration::from_millis(250),
            call_timeout: Duration::from_secs(15),
        }
    }
}

/// Retries transient failures with doubling delay. Other errors return at once.
pub async fn with_retry<T, F, Fut>(policy: RetryPolicy, call: F) -> Result<T, SourceError>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, SourceError>>,
{
    retry(policy, true, call).await
}

/// Like `with_retry`, but a timeout is final. The caller asks for a smaller span instead:
/// repeating a span the provider is too slow for only waits out the timeout again.
pub async fn with_range_retry<T, F, Fut>(policy: RetryPolicy, call: F) -> Result<T, SourceError>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, SourceError>>,
{
    retry(policy, false, call).await
}

async fn retry<T, F, Fut>(
    policy: RetryPolicy,
    retry_timeouts: bool,
    mut call: F,
) -> Result<T, SourceError>
where
    F: FnMut() -> Fut,
    Fut: Future<Output = Result<T, SourceError>>,
{
    let attempts = policy.attempts.max(1);
    let mut delay = policy.base_delay;
    let mut last = SourceError::Transport;
    for attempt in 0..attempts {
        let outcome = match tokio::time::timeout(policy.call_timeout, call()).await {
            Ok(result) => result,
            Err(_) => Err(SourceError::Timeout),
        };
        match outcome {
            Ok(value) => return Ok(value),
            Err(SourceError::Timeout) if !retry_timeouts => return Err(SourceError::Timeout),
            Err(e) if e.is_transient() => last = e,
            Err(e) => return Err(e),
        }
        if attempt + 1 < attempts {
            tokio::time::sleep(delay).await;
            delay = delay.saturating_mul(2);
        }
    }
    Err(last)
}

/// Maps a JSON-RPC error to a source error without keeping the provider's text, which can
/// repeat the request URL and with it the API key.
pub fn classify(error: &RpcError<TransportErrorKind>) -> SourceError {
    match error {
        RpcError::ErrorResp(payload) => classify_payload(payload),
        RpcError::DeserError { .. } | RpcError::NullResp => SourceError::Malformed,
        // An answer over the size cap is asked for again over fewer blocks. The transport has
        // no type for it, only this text, so the match holds for the pinned transport version;
        // `an_answer_over_the_cap_is_refused_as_too_large_a_range` fails if it changes.
        RpcError::Transport(TransportErrorKind::Custom(cause))
            if cause.to_string().starts_with("response body exceeds") =>
        {
            SourceError::RangeTooLarge
        }
        RpcError::Transport(_)
        | RpcError::SerError(_)
        | RpcError::UnsupportedFeature(_)
        | RpcError::LocalUsageError(_) => SourceError::Transport,
    }
}

fn classify_payload(payload: &ErrorPayload) -> SourceError {
    let message = payload.message.to_ascii_lowercase();
    let too_large = [
        "block range",
        "range",
        "more than",
        "too many",
        "exceed",
        "limit",
    ]
    .iter()
    .any(|hint| message.contains(hint));
    // Provider rate limits arrive as error responses too; those are retryable, not a range problem.
    let rate_limited = message.contains("rate") && message.contains("limit")
        || message.contains("too many requests")
        || payload.code == 429;
    if rate_limited {
        SourceError::Transport
    } else if too_large {
        SourceError::RangeTooLarge
    } else {
        SourceError::Rejected
    }
}

/// Alchemy network slug for a chain, or `None` when the chain has no Alchemy endpoint here.
pub fn alchemy_network(chain_id: ChainId) -> Option<&'static str> {
    Some(match chain_id {
        1 => "eth-mainnet",
        11_155_111 => "eth-sepolia",
        10 => "opt-mainnet",
        137 => "polygon-mainnet",
        8453 => "base-mainnet",
        84_532 => "base-sepolia",
        42_161 => "arb-mainnet",
        421_614 => "arb-sepolia",
        11_155_420 => "opt-sepolia",
        80_002 => "polygon-amoy",
        _ => return None,
    })
}

pub fn alchemy_url(chain_id: ChainId, api_key: &str) -> Option<Url> {
    let valid_key = !api_key.is_empty()
        && api_key.len() <= 128
        && api_key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    if !valid_key {
        return None;
    }
    Url::parse(&format!(
        "https://{}.g.alchemy.com/v2/{api_key}",
        alchemy_network(chain_id)?
    ))
    .ok()
}

/// A JSON-RPC client that follows no redirect, so the request and the key in its URL stay with
/// the configured endpoint, and that stops reading an answer at `max_response_bytes`.
///
/// # Errors
///
/// `ClientUnavailable` when the HTTP client cannot be built.
pub fn rpc_client(url: Url, max_response_bytes: usize) -> Result<RpcClient, SourceError> {
    let http = Client::builder()
        .redirect(redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .map_err(|_| SourceError::ClientUnavailable)?;
    let transport = Http::with_client(http, url)
        .with_settings(HttpTransportSettings::new().with_max_response_size(max_response_bytes));
    let is_local = transport.guess_local();
    Ok(ClientBuilder::default().transport(transport, is_local))
}

pub struct AlloyChainSource {
    clients: HashMap<ChainId, RpcClient>,
    policy: RetryPolicy,
}

// Clients hold URLs with API keys, so Debug names only the chains.
impl fmt::Debug for AlloyChainSource {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("AlloyChainSource")
            .field("chains", &self.clients.keys())
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Deserialize)]
struct HeaderHash {
    hash: B256,
}

#[derive(Debug, Deserialize)]
struct HeaderTime {
    timestamp: U64,
}

impl AlloyChainSource {
    /// # Errors
    ///
    /// `ClientUnavailable` when the HTTP client cannot be built.
    pub fn new(
        endpoints: impl IntoIterator<Item = (ChainId, Url)>,
        policy: RetryPolicy,
    ) -> Result<Self, SourceError> {
        let clients = endpoints
            .into_iter()
            .map(|(chain_id, url)| Ok((chain_id, rpc_client(url, MAX_RESPONSE_BYTES)?)))
            .collect::<Result<_, SourceError>>()?;
        Ok(Self { clients, policy })
    }

    fn client(&self, chain_id: ChainId) -> Result<&RpcClient, SourceError> {
        self.clients
            .get(&chain_id)
            .ok_or(SourceError::UnknownChain(chain_id))
    }
}

impl ChainSource for AlloyChainSource {
    async fn chain_head(&self, chain_id: ChainId) -> Result<u64, SourceError> {
        let client = self.client(chain_id)?;
        let head: U64 = with_retry(self.policy, || async {
            client
                .request_noparams("eth_blockNumber")
                .await
                .map_err(|e| classify(&e))
        })
        .await?;
        Ok(head.to())
    }

    async fn block_hash(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> Result<Option<B256>, SourceError> {
        let client = self.client(chain_id)?;
        let header: Option<HeaderHash> = with_retry(self.policy, || async {
            client
                .request(
                    "eth_getBlockByNumber",
                    (BlockNumberOrTag::Number(number), false),
                )
                .await
                .map_err(|e| classify(&e))
        })
        .await?;
        Ok(header.map(|h| h.hash))
    }

    async fn logs(&self, chain_id: ChainId, query: &LogQuery) -> Result<Vec<RawLog>, SourceError> {
        let client = self.client(chain_id)?;
        let mut filter = Filter::new()
            .from_block(query.from_block)
            .to_block(query.to_block)
            .event_signature(query.topic0.clone());
        if !query.addresses.is_empty() {
            filter = filter.address(query.addresses.clone());
        }
        let logs: Vec<Log> = with_range_retry(self.policy, || async {
            client
                .request("eth_getLogs", (&filter,))
                .await
                .map_err(|e| classify(&e))
        })
        .await?;
        logs.into_iter()
            .filter(|log| !log.removed)
            .map(|log| {
                Ok(RawLog {
                    address: log.address(),
                    topics: log.topics().to_vec(),
                    data: log.data().data.clone(),
                    block_number: log.block_number.ok_or(SourceError::Malformed)?,
                    tx_hash: log.transaction_hash.ok_or(SourceError::Malformed)?,
                    log_index: log.log_index.ok_or(SourceError::Malformed)?,
                })
            })
            .collect()
    }

    async fn call(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
    ) -> Result<Bytes, SourceError> {
        let client = self.client(chain_id)?;
        let request = TransactionRequest::default().to(to).input(data.into());
        with_retry(self.policy, || async {
            client
                .request("eth_call", (&request, BlockNumberOrTag::Latest))
                .await
                .map_err(|e| classify(&e))
        })
        .await
    }

    async fn call_at(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> Result<Bytes, SourceError> {
        let client = self.client(chain_id)?;
        let request = TransactionRequest::default().to(to).input(data.into());
        with_retry(self.policy, || async {
            client
                .request("eth_call", (&request, BlockNumberOrTag::Number(block)))
                .await
                .map_err(|e| classify(&e))
        })
        .await
    }

    async fn storage_at(
        &self,
        chain_id: ChainId,
        address: Address,
        slot: B256,
        block: u64,
    ) -> Result<B256, SourceError> {
        let client = self.client(chain_id)?;
        let word: U256 = with_retry(self.policy, || async {
            client
                .request(
                    "eth_getStorageAt",
                    (
                        address,
                        U256::from_be_bytes(slot.0),
                        BlockNumberOrTag::Number(block),
                    ),
                )
                .await
                .map_err(|e| classify(&e))
        })
        .await?;
        Ok(B256::from(word))
    }

    async fn block_timestamp(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> Result<Option<u64>, SourceError> {
        let client = self.client(chain_id)?;
        let header: Option<HeaderTime> = with_retry(self.policy, || async {
            client
                .request(
                    "eth_getBlockByNumber",
                    (BlockNumberOrTag::Number(number), false),
                )
                .await
                .map_err(|e| classify(&e))
        })
        .await?;
        Ok(header.map(|h| h.timestamp.to()))
    }

    async fn transaction(
        &self,
        chain_id: ChainId,
        hash: B256,
    ) -> Result<Option<TxInfo>, SourceError> {
        let client = self.client(chain_id)?;
        with_retry(self.policy, || async {
            client
                .request("eth_getTransactionByHash", (hash,))
                .await
                .map_err(|e| classify(&e))
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicU32, Ordering};

    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    fn payload(code: i64, message: &str) -> RpcError<TransportErrorKind> {
        RpcError::ErrorResp(ErrorPayload {
            code,
            message: message.to_owned().into(),
            data: None,
        })
    }

    #[test]
    fn range_and_result_limits_are_range_errors() {
        for message in [
            "query returned more than 10000 results",
            "Log response size exceeded",
            "eth_getLogs requests with up to a 10 block range",
            "block range too large",
        ] {
            assert_eq!(
                classify(&payload(-32005, message)),
                SourceError::RangeTooLarge,
                "{message}"
            );
        }
    }

    #[test]
    fn rate_limits_are_retryable_not_range_errors() {
        assert_eq!(
            classify(&payload(429, "Too Many Requests")),
            SourceError::Transport
        );
        assert_eq!(
            classify(&payload(-32005, "daily request rate limit reached")),
            SourceError::Transport
        );
    }

    #[test]
    fn other_errors_are_rejections() {
        assert_eq!(
            classify(&payload(-32601, "method not found")),
            SourceError::Rejected
        );
        assert_eq!(classify(&RpcError::NullResp), SourceError::Malformed);
    }

    #[test]
    fn every_supported_testnet_has_an_alchemy_network() {
        for chain_id in [11_155_111, 84_532, 421_614, 11_155_420, 80_002] {
            assert!(alchemy_network(chain_id).is_some(), "{chain_id}");
        }
    }

    #[test]
    fn alchemy_urls_use_the_table_and_reject_odd_keys() {
        let url = alchemy_url(8453, "abc_DEF-123").unwrap();
        assert_eq!(
            url.as_str(),
            "https://base-mainnet.g.alchemy.com/v2/abc_DEF-123"
        );
        assert!(alchemy_url(999_999, "abc").is_none());
        assert!(alchemy_url(1, "").is_none());
        assert!(alchemy_url(1, "a/../b").is_none());
        assert!(alchemy_url(1, "k@evil.example").is_none());
    }

    #[test]
    fn debug_output_names_no_endpoint() {
        let source = AlloyChainSource::new(
            [(
                1,
                Url::parse("https://eth-mainnet.g.alchemy.com/v2/secretkey").unwrap(),
            )],
            RetryPolicy::default(),
        )
        .unwrap();
        let shown = format!("{source:?}");
        assert!(!shown.contains("secretkey") && !shown.contains("alchemy"));
    }

    /// Answers every connection with `response`.
    async fn node(response: String) -> Url {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let mut buffer = [0_u8; 4096];
                let _ = socket.read(&mut buffer).await;
                let _ = socket.write_all(response.as_bytes()).await;
            }
        });
        url.parse().unwrap()
    }

    fn answer(body: &str) -> String {
        format!(
            "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\
             content-length: {}\r\nconnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    async fn block_number(url: Url, max_response_bytes: usize) -> Result<U64, SourceError> {
        rpc_client(url, max_response_bytes)
            .unwrap()
            .request_noparams("eth_blockNumber")
            .await
            .map_err(|e| classify(&e))
    }

    const HEAD: &str = r#"{"jsonrpc":"2.0","id":0,"result":"0x7"}"#;

    #[tokio::test]
    async fn a_redirect_is_not_followed() {
        let elsewhere = node(answer(HEAD)).await;
        let redirect = node(format!(
            "HTTP/1.1 307 Temporary Redirect\r\nlocation: {elsewhere}\r\n\
             content-length: 0\r\nconnection: close\r\n\r\n"
        ))
        .await;
        assert_eq!(
            block_number(redirect, HEAD.len()).await,
            Err(SourceError::Transport)
        );
    }

    #[tokio::test]
    async fn an_answer_over_the_cap_is_refused_as_too_large_a_range() {
        let url = node(answer(HEAD)).await;
        assert_eq!(
            block_number(url.clone(), HEAD.len()).await,
            Ok(U64::from(7))
        );
        assert_eq!(
            block_number(url, HEAD.len() - 1).await,
            Err(SourceError::RangeTooLarge)
        );
    }

    #[tokio::test(start_paused = true)]
    async fn transient_failures_are_retried_up_to_the_limit() {
        let calls = AtomicU32::new(0);
        let result = with_retry(RetryPolicy::default(), || async {
            if calls.fetch_add(1, Ordering::SeqCst) < 2 {
                Err(SourceError::Transport)
            } else {
                Ok(7u64)
            }
        })
        .await;
        assert_eq!(result, Ok(7));
        assert_eq!(calls.load(Ordering::SeqCst), 3);

        let calls = AtomicU32::new(0);
        let result: Result<u64, _> = with_retry(RetryPolicy::default(), || async {
            calls.fetch_add(1, Ordering::SeqCst);
            Err(SourceError::Transport)
        })
        .await;
        assert_eq!(result, Err(SourceError::Transport));
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn a_range_call_that_times_out_is_not_repeated() {
        let calls = AtomicU32::new(0);
        let result: Result<u64, _> = with_range_retry(RetryPolicy::default(), || async {
            calls.fetch_add(1, Ordering::SeqCst);
            std::future::pending().await
        })
        .await;
        assert_eq!(result, Err(SourceError::Timeout));
        assert_eq!(calls.load(Ordering::SeqCst), 1);

        let calls = AtomicU32::new(0);
        let result: Result<u64, _> = with_range_retry(RetryPolicy::default(), || async {
            calls.fetch_add(1, Ordering::SeqCst);
            Err(SourceError::Transport)
        })
        .await;
        assert_eq!(result, Err(SourceError::Transport));
        assert_eq!(calls.load(Ordering::SeqCst), 3);
    }

    #[tokio::test(start_paused = true)]
    async fn permanent_failures_are_not_retried() {
        let calls = AtomicU32::new(0);
        let result: Result<u64, _> = with_retry(RetryPolicy::default(), || async {
            calls.fetch_add(1, Ordering::SeqCst);
            Err(SourceError::RangeTooLarge)
        })
        .await;
        assert_eq!(result, Err(SourceError::RangeTooLarge));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn a_hung_call_times_out() {
        let policy = RetryPolicy {
            attempts: 2,
            ..RetryPolicy::default()
        };
        let result: Result<u64, _> = with_retry(policy, std::future::pending).await;
        assert_eq!(result, Err(SourceError::Timeout));
    }
}

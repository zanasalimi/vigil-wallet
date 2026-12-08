//! The chain backend over JSON-RPC. Alchemy is the provider; every call has a timeout and a
//! bounded number of retries, and none of the provider's error text is kept.

use std::collections::HashMap;
use std::fmt;
use std::time::{Duration, Instant};

use alloy_primitives::{Address, B256, Bytes, U64, U256};
use alloy_rpc_client::{ClientBuilder, RpcClient};
use alloy_rpc_types_eth::{BlockNumberOrTag, Filter, Log, TransactionRequest};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use serde_json::json;
use tokio::runtime::Handle;
use url::Url;
use vigil_simulator::{AccountState, BlockContext, StateError, StateSource};
use vigil_watcher::error::SourceError;
use vigil_watcher::provider::{RetryPolicy, alchemy_url, classify, with_retry};

use super::{BoxFuture, Chain, ChainError, ChainLog, LogFilter, PinnedState, SUPPORTED_CHAINS};

#[derive(Debug, Clone, Copy)]
pub struct RpcSettings {
    /// Head, logs, calls and the block header.
    pub bulk: RetryPolicy,
    /// Each state read of a simulation.
    pub state: RetryPolicy,
    /// The whole simulation's reads together; after it every read fails.
    pub simulation_deadline: Duration,
}

impl Default for RpcSettings {
    fn default() -> Self {
        Self {
            bulk: RetryPolicy {
                attempts: 3,
                base_delay: Duration::from_millis(250),
                call_timeout: Duration::from_secs(10),
            },
            state: RetryPolicy {
                attempts: 2,
                base_delay: Duration::from_millis(100),
                call_timeout: Duration::from_secs(3),
            },
            simulation_deadline: Duration::from_secs(6),
        }
    }
}

pub struct RpcChain {
    clients: HashMap<u64, RpcClient>,
    settings: RpcSettings,
}

// The clients hold URLs with the API key, so Debug names only the chains.
impl fmt::Debug for RpcChain {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("RpcChain")
            .field("chains", &self.clients.keys())
            .finish_non_exhaustive()
    }
}

impl RpcChain {
    /// Alchemy endpoints for every supported chain.
    ///
    /// # Errors
    ///
    /// `Rejected` when the key is not a plain alphanumeric key.
    pub fn alchemy(key: &SecretString, settings: RpcSettings) -> Result<Self, ChainError> {
        let endpoints = SUPPORTED_CHAINS
            .iter()
            .map(|chain_id| {
                alchemy_url(*chain_id, key.expose_secret())
                    .map(|url| (*chain_id, url))
                    .ok_or(ChainError::Rejected)
            })
            .collect::<Result<Vec<_>, _>>()?;
        Ok(Self::with_endpoints(endpoints, settings))
    }

    pub fn with_endpoints(
        endpoints: impl IntoIterator<Item = (u64, Url)>,
        settings: RpcSettings,
    ) -> Self {
        let clients = endpoints
            .into_iter()
            .map(|(chain_id, url)| (chain_id, ClientBuilder::default().http(url)))
            .collect();
        Self { clients, settings }
    }

    fn client(&self, chain_id: u64) -> Result<&RpcClient, ChainError> {
        self.clients
            .get(&chain_id)
            .ok_or(ChainError::UnsupportedChain)
    }
}

fn convert(error: SourceError) -> ChainError {
    match error {
        SourceError::Timeout | SourceError::Transport => ChainError::Unavailable,
        SourceError::RangeTooLarge => ChainError::RangeTooLarge,
        SourceError::Malformed => ChainError::Malformed,
        SourceError::Rejected => ChainError::Rejected,
        SourceError::UnknownChain(_) => ChainError::UnsupportedChain,
    }
}

#[derive(Debug, Deserialize)]
struct Header {
    number: U64,
    hash: B256,
    timestamp: U64,
    #[serde(rename = "gasLimit")]
    gas_limit: U64,
    #[serde(rename = "baseFeePerGas", default)]
    base_fee_per_gas: Option<U64>,
    #[serde(default)]
    miner: Address,
    #[serde(rename = "mixHash", default)]
    mix_hash: B256,
    #[serde(rename = "excessBlobGas", default)]
    excess_blob_gas: Option<U64>,
}

impl Chain for RpcChain {
    fn head(&self, chain_id: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        Box::pin(async move {
            let client = self.client(chain_id)?;
            let head: U64 = with_retry(self.settings.bulk, || async {
                client
                    .request_noparams("eth_blockNumber")
                    .await
                    .map_err(|e| classify(&e))
            })
            .await
            .map_err(convert)?;
            Ok(head.to())
        })
    }

    fn logs(
        &self,
        chain_id: u64,
        filter: LogFilter,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, ChainError>> {
        Box::pin(async move {
            let client = self.client(chain_id)?;
            let mut query = Filter::new()
                .from_block(filter.from_block)
                .to_block(filter.to_block)
                .event_signature(filter.topic0);
            if !filter.addresses.is_empty() {
                query = query.address(filter.addresses);
            }
            if let Some(topic1) = filter.topic1 {
                query = query.topic1(topic1);
            }
            let logs: Vec<Log> = with_retry(self.settings.bulk, || async {
                client
                    .request("eth_getLogs", (&query,))
                    .await
                    .map_err(|e| classify(&e))
            })
            .await
            .map_err(convert)?;
            logs.into_iter()
                .filter(|log| !log.removed)
                .map(|log| {
                    Ok(ChainLog {
                        address: log.address(),
                        topics: log.topics().to_vec(),
                        data: log.data().data.clone(),
                        block_number: log.block_number.ok_or(ChainError::Malformed)?,
                        log_index: log.log_index.ok_or(ChainError::Malformed)?,
                    })
                })
                .collect()
        })
    }

    fn call(
        &self,
        chain_id: u64,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async move {
            let client = self.client(chain_id)?;
            let request = TransactionRequest::default().to(to).input(data.into());
            with_retry(self.settings.bulk, || async {
                client
                    .request("eth_call", (&request, BlockNumberOrTag::Number(block)))
                    .await
                    .map_err(|e| classify(&e))
            })
            .await
            .map_err(convert)
        })
    }

    fn code(
        &self,
        chain_id: u64,
        address: Address,
        block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async move {
            let client = self.client(chain_id)?;
            with_retry(self.settings.bulk, || async {
                client
                    .request("eth_getCode", (address, BlockNumberOrTag::Number(block)))
                    .await
                    .map_err(|e| classify(&e))
            })
            .await
            .map_err(convert)
        })
    }

    fn storage(
        &self,
        chain_id: u64,
        address: Address,
        slot: B256,
        block: u64,
    ) -> BoxFuture<'_, Result<B256, ChainError>> {
        Box::pin(async move {
            let client = self.client(chain_id)?;
            with_retry(self.settings.bulk, || async {
                client
                    .request(
                        "eth_getStorageAt",
                        (address, slot, BlockNumberOrTag::Number(block)),
                    )
                    .await
                    .map_err(|e| classify(&e))
            })
            .await
            .map_err(convert)
        })
    }

    fn block_time(&self, chain_id: u64, block: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        #[derive(Debug, Deserialize)]
        struct Stamp {
            timestamp: U64,
        }
        Box::pin(async move {
            let client = self.client(chain_id)?;
            let header: Option<Stamp> = with_retry(self.settings.bulk, || async {
                client
                    .request(
                        "eth_getBlockByNumber",
                        (BlockNumberOrTag::Number(block), false),
                    )
                    .await
                    .map_err(|e| classify(&e))
            })
            .await
            .map_err(convert)?;
            Ok(header.ok_or(ChainError::Malformed)?.timestamp.to())
        })
    }

    fn pin(&self, chain_id: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        Box::pin(async move {
            let client = self.client(chain_id)?;
            let header: Option<Header> = with_retry(self.settings.bulk, || async {
                client
                    .request("eth_getBlockByNumber", ("latest", false))
                    .await
                    .map_err(|e| classify(&e))
            })
            .await
            .map_err(convert)?;
            let header = header.ok_or(ChainError::Malformed)?;
            Ok(Box::new(RpcState {
                runtime: Handle::current(),
                client: client.clone(),
                policy: self.settings.state,
                deadline: Instant::now() + self.settings.simulation_deadline,
                chain_id,
                block_hash: header.hash,
                block: block_context(&header)?,
            }) as PinnedState)
        })
    }
}

fn block_context(header: &Header) -> Result<BlockContext, ChainError> {
    Ok(BlockContext {
        number: header.number.to(),
        timestamp: header.timestamp.to(),
        // A chain without a base fee has nothing to charge; the simulator then charges none.
        basefee: header.base_fee_per_gas.map_or(0, |fee| fee.to()),
        coinbase: header.miner,
        prevrandao: header.mix_hash,
        gas_limit: header.gas_limit.to(),
        excess_blob_gas: header.excess_blob_gas.map_or(0, |gas| gas.to()),
        // Blob transactions are not simulated, so only the BLOBBASEFEE opcode can read this;
        // the protocol minimum is the right value for a chain with no blob demand.
        blob_gasprice: 1,
    })
}

/// State of one block, read through blocking calls into the async client. It lives on the
/// blocking thread that runs the simulation.
struct RpcState {
    runtime: Handle,
    client: RpcClient,
    policy: RetryPolicy,
    deadline: Instant,
    chain_id: u64,
    block_hash: B256,
    block: BlockContext,
}

impl RpcState {
    /// Reads are addressed by block hash, so a reorg cannot mix two blocks into one answer.
    fn at_block(&self) -> serde_json::Value {
        json!({ "blockHash": self.block_hash })
    }

    fn read<T>(
        &self,
        call: impl AsyncFn(&RpcClient) -> Result<T, SourceError>,
    ) -> Result<T, StateError> {
        let remaining = self.deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(StateError::Unavailable);
        }
        let attempt = with_retry(self.policy, || call(&self.client));
        self.runtime
            .block_on(async { tokio::time::timeout(remaining, attempt).await })
            .map_err(|_| StateError::Unavailable)?
            .map_err(|_| StateError::Unavailable)
    }
}

impl StateSource for RpcState {
    fn chain_id(&self) -> u64 {
        self.chain_id
    }

    fn block(&self) -> BlockContext {
        self.block.clone()
    }

    fn account(&self, address: Address) -> Result<Option<AccountState>, StateError> {
        let at = self.at_block();
        let (balance, nonce, code): (U256, U64, Bytes) = self.read(async |client| {
            let balance = client.request("eth_getBalance", (address, &at));
            let nonce = client.request("eth_getTransactionCount", (address, &at));
            let code = client.request("eth_getCode", (address, &at));
            let (balance, nonce, code) = tokio::join!(balance, nonce, code);
            Ok((
                balance.map_err(|e| classify(&e))?,
                nonce.map_err(|e| classify(&e))?,
                code.map_err(|e| classify(&e))?,
            ))
        })?;
        // The node does not say whether an empty account exists; an untouched one reads the same.
        if balance.is_zero() && nonce.is_zero() && code.is_empty() {
            return Ok(None);
        }
        Ok(Some(AccountState {
            balance,
            nonce: nonce.to(),
            code,
        }))
    }

    fn storage(&self, address: Address, slot: U256) -> Result<U256, StateError> {
        let at = self.at_block();
        let slot = B256::from(slot);
        self.read(async |client| {
            client
                .request("eth_getStorageAt", (address, slot, &at))
                .await
                .map_err(|e| classify(&e))
        })
    }

    fn block_hash(&self, number: u64) -> Result<B256, StateError> {
        #[derive(Debug, Deserialize)]
        struct Hash {
            hash: B256,
        }
        let header: Option<Hash> = self.read(async |client| {
            client
                .request(
                    "eth_getBlockByNumber",
                    (BlockNumberOrTag::Number(number), false),
                )
                .await
                .map_err(|e| classify(&e))
        })?;
        Ok(header.map_or(B256::ZERO, |header| header.hash))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_simulated_block_takes_the_heads_coinbase_time_fee_and_randomness() {
        let header: Header = serde_json::from_value(serde_json::json!({
            "number": "0x1406f40",
            "hash": format!("0x{}", "11".repeat(32)),
            "timestamp": "0x671db480",
            "gasLimit": "0x2255100",
            "baseFeePerGas": "0x2540be400",
            "miner": "0x00000000000000000000000000000000c0ffee00",
            "mixHash": format!("0x{}", "22".repeat(32)),
            "excessBlobGas": "0x0",
        }))
        .unwrap();
        let block = block_context(&header).unwrap();
        assert_eq!(block.number, 0x0140_6f40);
        assert_eq!(block.timestamp, 0x671d_b480);
        assert_eq!(block.basefee, 10_000_000_000);
        assert_eq!(block.gas_limit, 0x0225_5100);
        assert_eq!(
            block.coinbase,
            alloy_primitives::address!("00000000000000000000000000000000c0ffee00")
        );
        assert_eq!(block.prevrandao, B256::repeat_byte(0x22));
    }

    #[test]
    fn debug_output_names_no_endpoint_or_key() {
        let key = SecretString::from("secretkey123".to_owned());
        let chain = RpcChain::alchemy(&key, RpcSettings::default()).unwrap();
        let shown = format!("{chain:?}");
        assert!(!shown.contains("secretkey123") && !shown.contains("alchemy"));
    }

    #[test]
    fn a_key_with_path_characters_is_refused() {
        let key = SecretString::from("a/../b".to_owned());
        assert_eq!(
            RpcChain::alchemy(&key, RpcSettings::default()).err(),
            Some(ChainError::Rejected)
        );
    }

    #[test]
    fn every_supported_chain_has_an_endpoint() {
        let key = SecretString::from("k".to_owned());
        let chain = RpcChain::alchemy(&key, RpcSettings::default()).unwrap();
        for id in SUPPORTED_CHAINS {
            assert!(chain.client(id).is_ok(), "{id}");
        }
        assert_eq!(chain.client(56).err(), Some(ChainError::UnsupportedChain));
    }
}

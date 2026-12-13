//! The chain backend over JSON-RPC. Alchemy is the provider; every call has a timeout and a
//! bounded number of retries, and none of the provider's error text is kept.

use std::collections::{BTreeSet, HashMap};
use std::fmt;
use std::future::Future;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use alloy_primitives::{Address, B256, Bytes, U64, U256};
use alloy_rpc_client::{ClientBuilder, RpcClient};
use alloy_rpc_types_eth::{BlockNumberOrTag, Filter, Log, TransactionRequest};
use secrecy::{ExposeSecret, SecretString};
use serde::Deserialize;
use serde_json::json;
use tokio::runtime::Handle;
use url::Url;
use vigil_simulator::{
    AccountState, BlockContext, StateError, StateSource, Transaction, blob_base_fee, next_base_fee,
};
use vigil_watcher::error::SourceError;
use vigil_watcher::provider::{RetryPolicy, alchemy_url, classify, with_retry};

use super::{BoxFuture, Chain, ChainError, ChainLog, LogFilter, PinnedState, SUPPORTED_CHAINS};
use crate::concurrent::join_all;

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
            simulation_deadline: Duration::from_millis(3_500),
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

    /// Puts the given endpoints in place of the ones for their chains.
    #[must_use]
    pub fn with_overrides(mut self, endpoints: impl IntoIterator<Item = (u64, Url)>) -> Self {
        for (chain_id, url) in endpoints {
            self.clients
                .insert(chain_id, ClientBuilder::default().http(url));
        }
        self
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
    #[serde(rename = "gasUsed")]
    gas_used: U64,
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
                        tx_hash: log.transaction_hash.ok_or(ChainError::Malformed)?,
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

    fn transaction_sender(
        &self,
        chain_id: u64,
        hash: B256,
    ) -> BoxFuture<'_, Result<Option<Address>, ChainError>> {
        #[derive(Debug, Deserialize)]
        struct Sender {
            from: Address,
        }
        Box::pin(async move {
            let client = self.client(chain_id)?;
            let found: Option<Sender> = with_retry(self.settings.bulk, || async {
                client
                    .request("eth_getTransactionByHash", (hash,))
                    .await
                    .map_err(|e| classify(&e))
            })
            .await
            .map_err(convert)?;
            Ok(found.map(|tx| tx.from))
        })
    }

    fn pin(&self, chain_id: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        Box::pin(async move { Ok(Box::new(self.pin_state(chain_id).await?) as PinnedState) })
    }

    fn pin_for(
        &self,
        chain_id: u64,
        transaction: &Transaction,
    ) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        let transaction = transaction.clone();
        Box::pin(async move {
            let mut state = self.pin_state(chain_id).await?;
            state.warm(&transaction).await;
            // The reads' clock starts once the state is warm, so the warm-up does not eat it.
            state.deadline = Instant::now() + self.settings.simulation_deadline;
            Ok(Box::new(state) as PinnedState)
        })
    }
}

impl RpcChain {
    async fn pin_state(&self, chain_id: u64) -> Result<RpcState, ChainError> {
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
        Ok(RpcState {
            runtime: Handle::current(),
            client: client.clone(),
            policy: self.settings.state,
            deadline: Instant::now() + self.settings.simulation_deadline,
            chain_id,
            block_hash: header.hash,
            block: block_context(&header)?,
            cache: Mutex::default(),
        })
    }
}

fn block_context(header: &Header) -> Result<BlockContext, ChainError> {
    Ok(BlockContext {
        number: header.number.to(),
        timestamp: header.timestamp.to(),
        // The transaction lands in the next block, whose base fee the head fixes. A chain
        // without a base fee has nothing to charge; the simulator then charges none.
        basefee: header.base_fee_per_gas.map_or(0, |fee| {
            next_base_fee(fee.to(), header.gas_used.to(), header.gas_limit.to())
        }),
        coinbase: header.miner,
        prevrandao: header.mix_hash,
        gas_limit: header.gas_limit.to(),
        excess_blob_gas: header.excess_blob_gas.map_or(0, |gas| gas.to()),
        blob_gasprice: blob_base_fee(header.excess_blob_gas.map_or(0, |gas| gas.to())),
    })
}

/// What has been read from the pinned block. The block is fixed, so a value never changes, and
/// the second run of a simulation and the checks after it find everything already here.
#[derive(Default)]
struct Cache {
    accounts: HashMap<Address, Option<AccountState>>,
    slots: HashMap<(Address, U256), U256>,
    hashes: HashMap<u64, B256>,
}

/// The accounts and slots that are fetched before a simulation starts, at most.
const WARM_ACCOUNTS: usize = 24;
const WARM_SLOTS: usize = 48;
/// The access list and the reads it names together; past it the simulation reads on demand.
const WARM_BUDGET: Duration = Duration::from_millis(2_200);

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
    cache: Mutex<Cache>,
}

impl RpcState {
    /// Reads are addressed by block hash, so a reorg cannot mix two blocks into one answer.
    fn at_block(&self) -> serde_json::Value {
        json!({ "blockHash": self.block_hash })
    }

    async fn read<T, F>(&self, call: impl Fn(RpcClient) -> F + Send) -> Result<T, StateError>
    where
        F: Future<Output = Result<T, SourceError>> + Send,
        T: Send,
    {
        let remaining = self.deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(StateError::Unavailable);
        }
        let attempt = with_retry(self.policy, || call(self.client.clone()));
        tokio::time::timeout(remaining, attempt)
            .await
            .map_err(|_| StateError::Unavailable)?
            .map_err(|_| StateError::Unavailable)
    }

    fn cached<T>(&self, pick: impl FnOnce(&Cache) -> Option<T>) -> Option<T> {
        self.cache.lock().ok().and_then(|cache| pick(&cache))
    }

    fn remember(&self, put: impl FnOnce(&mut Cache)) {
        if let Ok(mut cache) = self.cache.lock() {
            put(&mut cache);
        }
    }

    async fn fetch_account(&self, address: Address) -> Result<Option<AccountState>, StateError> {
        if let Some(known) = self.cached(|cache| cache.accounts.get(&address).cloned()) {
            return Ok(known);
        }
        let at = self.at_block();
        let (balance, nonce, code): (U256, U64, Bytes) = self
            .read(|client| {
                let at = at.clone();
                async move {
                    let balance = client.request("eth_getBalance", (address, &at));
                    let nonce = client.request("eth_getTransactionCount", (address, &at));
                    let code = client.request("eth_getCode", (address, &at));
                    let (balance, nonce, code) = tokio::join!(balance, nonce, code);
                    Ok((
                        balance.map_err(|e| classify(&e))?,
                        nonce.map_err(|e| classify(&e))?,
                        code.map_err(|e| classify(&e))?,
                    ))
                }
            })
            .await?;
        // The node does not say whether an empty account exists; an untouched one reads the same.
        let account =
            (!(balance.is_zero() && nonce.is_zero() && code.is_empty())).then(|| AccountState {
                balance,
                nonce: nonce.to(),
                code,
            });
        self.remember(|cache| {
            cache.accounts.insert(address, account.clone());
        });
        Ok(account)
    }

    async fn fetch_storage(&self, address: Address, slot: U256) -> Result<U256, StateError> {
        if let Some(known) = self.cached(|cache| cache.slots.get(&(address, slot)).copied()) {
            return Ok(known);
        }
        let at = self.at_block();
        let key = B256::from(slot);
        let value: U256 = self
            .read(|client| {
                let at = at.clone();
                async move {
                    client
                        .request("eth_getStorageAt", (address, key, &at))
                        .await
                        .map_err(|e| classify(&e))
                }
            })
            .await?;
        self.remember(|cache| {
            cache.slots.insert((address, slot), value);
        });
        Ok(value)
    }

    /// Fetches, side by side, what the transaction is about to read, so the simulation finds it
    /// in the cache instead of reading it one value at a time. The node's access list names the
    /// accounts and slots the transaction touches. It is only a hint: a wrong or missing one
    /// leaves the simulation to read on demand, exactly as before, and nothing is trusted from
    /// it because every value still comes from the pinned block.
    async fn warm(&self, transaction: &Transaction) {
        let _ = tokio::time::timeout(WARM_BUDGET, async {
            let mut accounts = BTreeSet::from([transaction.from, self.block.coinbase]);
            accounts.extend(transaction.to);
            let mut slots: BTreeSet<(Address, U256)> = BTreeSet::new();
            for (address, keys) in self.access_list(transaction).await {
                accounts.insert(address);
                slots.extend(
                    keys.into_iter()
                        .map(|key| (address, U256::from_be_bytes(key.0))),
                );
            }
            let mut reads: Vec<BoxFuture<'_, ()>> = Vec::new();
            for address in accounts.into_iter().take(WARM_ACCOUNTS) {
                reads.push(Box::pin(async move {
                    let _ = self.fetch_account(address).await;
                }));
            }
            for (address, slot) in slots.into_iter().take(WARM_SLOTS) {
                reads.push(Box::pin(async move {
                    let _ = self.fetch_storage(address, slot).await;
                }));
            }
            join_all(reads).await;
        })
        .await;
    }

    async fn access_list(&self, transaction: &Transaction) -> Vec<(Address, Vec<B256>)> {
        #[derive(Debug, Deserialize)]
        struct Entry {
            address: Address,
            #[serde(rename = "storageKeys", default)]
            storage_keys: Vec<B256>,
        }
        #[derive(Debug, Deserialize)]
        struct Listed {
            #[serde(rename = "accessList", default)]
            access_list: Vec<Entry>,
        }
        let request = json!({
            "from": transaction.from,
            "to": transaction.to,
            "value": transaction.value,
            "data": transaction.data,
            "gas": U64::from(transaction.gas_limit),
        });
        let listed: Result<Listed, _> = self
            .read(|client| {
                let (request, at) = (request.clone(), self.at_block());
                async move {
                    client
                        .request("eth_createAccessList", (&request, &at))
                        .await
                        .map_err(|e| classify(&e))
                }
            })
            .await;
        listed.map_or_else(
            |_| Vec::new(),
            |listed| {
                listed
                    .access_list
                    .into_iter()
                    .map(|entry| (entry.address, entry.storage_keys))
                    .collect()
            },
        )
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
        self.runtime.block_on(self.fetch_account(address))
    }

    fn storage(&self, address: Address, slot: U256) -> Result<U256, StateError> {
        self.runtime.block_on(self.fetch_storage(address, slot))
    }

    fn block_hash(&self, number: u64) -> Result<B256, StateError> {
        #[derive(Debug, Deserialize)]
        struct Hash {
            hash: B256,
        }
        if let Some(known) = self.cached(|cache| cache.hashes.get(&number).copied()) {
            return Ok(known);
        }
        let header: Option<Hash> = self.runtime.block_on(self.read(|client| async move {
            client
                .request(
                    "eth_getBlockByNumber",
                    (BlockNumberOrTag::Number(number), false),
                )
                .await
                .map_err(|e| classify(&e))
        }))?;
        let hash = header.map_or(B256::ZERO, |header| header.hash);
        self.remember(|cache| {
            cache.hashes.insert(number, hash);
        });
        Ok(hash)
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use alloy_primitives::address;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    #[test]
    fn the_simulated_block_is_the_next_one_and_prices_blobs_from_the_header() {
        let header = |used: &str, excess: &str| -> Header {
            serde_json::from_value(serde_json::json!({
                "number": "0x1", "hash": format!("0x{}", "11".repeat(32)),
                "timestamp": "0x1", "gasLimit": "0x1c9c380", "gasUsed": used,
                "baseFeePerGas": "0x3e8", "excessBlobGas": excess,
            }))
            .unwrap()
        };
        // A full block raises the base fee by an eighth, an empty one lowers it by an eighth.
        assert_eq!(
            block_context(&header("0x1c9c380", "0x0")).unwrap().basefee,
            1_125
        );
        assert_eq!(block_context(&header("0x0", "0x0")).unwrap().basefee, 875);
        assert_eq!(
            block_context(&header("0xe4e1c0", "0x0"))
                .unwrap()
                .blob_gasprice,
            1
        );
        assert!(
            block_context(&header("0x0", "0x2faf080"))
                .unwrap()
                .blob_gasprice
                > 1
        );
    }

    #[test]
    fn the_simulated_block_takes_the_heads_coinbase_time_fee_and_randomness() {
        let header: Header = serde_json::from_value(serde_json::json!({
            "number": "0x1406f40",
            "hash": format!("0x{}", "11".repeat(32)),
            "timestamp": "0x671db480",
            "gasLimit": "0x2255100",
            "gasUsed": "0x112a880",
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

    type Counts = Arc<Mutex<HashMap<String, usize>>>;

    const HASH: &str = "0x1111111111111111111111111111111111111111111111111111111111111111";
    const LISTED: Address = address!("00000000000000000000000000000000000000d1");
    const SENDER: Address = address!("00000000000000000000000000000000000000a1");
    const TARGET: Address = address!("00000000000000000000000000000000000000b1");

    /// A node that answers every read with a fixed value and counts the calls by method.
    async fn node(counts: Counts, access_list: bool) -> Url {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = Url::parse(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    return;
                };
                let counts = Arc::clone(&counts);
                tokio::spawn(async move {
                    let mut request = Vec::new();
                    let mut buffer = [0_u8; 4096];
                    let body = loop {
                        let read = socket.read(&mut buffer).await.unwrap_or(0);
                        if read == 0 {
                            return;
                        }
                        request.extend_from_slice(&buffer[..read]);
                        let text = String::from_utf8_lossy(&request).into_owned();
                        if let Some((head, body)) = text.split_once("\r\n\r\n") {
                            let length = head
                                .lines()
                                .find_map(|line| {
                                    line.to_ascii_lowercase()
                                        .strip_prefix("content-length:")
                                        .and_then(|v| v.trim().parse::<usize>().ok())
                                })
                                .unwrap_or(0);
                            if body.len() >= length {
                                break body.to_owned();
                            }
                        }
                    };
                    let call: serde_json::Value = serde_json::from_str(&body).unwrap();
                    let method = call["method"].as_str().unwrap().to_owned();
                    *counts.lock().unwrap().entry(method.clone()).or_default() += 1;
                    let result = match method.as_str() {
                        "eth_getBlockByNumber" => json!({
                            "number": "0x10", "hash": HASH, "timestamp": "0x64",
                            "gasLimit": "0x1c9c380", "gasUsed": "0xe4e1c0", "baseFeePerGas": "0x7"
                        }),
                        "eth_getBalance" | "eth_getTransactionCount" => json!("0x1"),
                        "eth_getCode" => json!("0x6000"),
                        "eth_getStorageAt" => json!("0x2"),
                        _ if access_list => json!({
                            "accessList": [{
                                "address": LISTED,
                                "storageKeys": [
                                    "0x0000000000000000000000000000000000000000000000000000000000000001"
                                ]
                            }],
                            "gasUsed": "0x5208"
                        }),
                        _ => json!(null),
                    };
                    let answer = if method == "eth_createAccessList" && !access_list {
                        json!({"jsonrpc": "2.0", "id": call["id"], "error": {"code": -32000, "message": "no"}})
                    } else {
                        json!({"jsonrpc": "2.0", "id": call["id"], "result": result})
                    }
                    .to_string();
                    let reply = format!(
                        "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{answer}",
                        answer.len()
                    );
                    let _ = socket.write_all(reply.as_bytes()).await;
                });
            }
        });
        url
    }

    fn chain_on(url: Url) -> RpcChain {
        RpcChain::with_endpoints([(1, url)], RpcSettings::default())
    }

    fn transaction() -> Transaction {
        Transaction {
            from: SENDER,
            to: Some(TARGET),
            value: U256::ZERO,
            data: Bytes::new(),
            gas_limit: 100_000,
            chain_id: 1,
            max_fee_per_gas: 10,
            max_priority_fee_per_gas: Some(1),
            access_list: Vec::new(),
        }
    }

    fn total(counts: &Counts, method: &str) -> usize {
        counts.lock().unwrap().get(method).copied().unwrap_or(0)
    }

    #[tokio::test]
    async fn a_value_read_twice_from_one_pinned_block_is_asked_for_once() {
        let counts = Counts::default();
        let chain = chain_on(node(Arc::clone(&counts), false).await);
        let state = chain.pin(1).await.unwrap();
        let twice = tokio::task::spawn_blocking(move || {
            let first = (state.account(TARGET), state.storage(TARGET, U256::ONE));
            let second = (state.account(TARGET), state.storage(TARGET, U256::ONE));
            (first, second)
        })
        .await
        .unwrap();
        assert_eq!(twice.0, twice.1);
        assert_eq!(total(&counts, "eth_getCode"), 1);
        assert_eq!(total(&counts, "eth_getStorageAt"), 1);
    }

    #[tokio::test]
    async fn the_state_a_transaction_will_read_is_fetched_before_the_simulation_starts() {
        let counts = Counts::default();
        let chain = chain_on(node(Arc::clone(&counts), true).await);
        let state = chain.pin_for(1, &transaction()).await.unwrap();
        let before: Vec<usize> = ["eth_createAccessList", "eth_getCode", "eth_getStorageAt"]
            .iter()
            .map(|method| total(&counts, method))
            .collect();
        // Sender, target, coinbase and the listed account.
        assert_eq!(before, vec![1, 4, 1]);
        tokio::task::spawn_blocking(move || {
            for address in [SENDER, TARGET, LISTED] {
                assert!(state.account(address).is_ok());
            }
            assert!(state.storage(LISTED, U256::ONE).is_ok());
        })
        .await
        .unwrap();
        let after: Vec<usize> = ["eth_createAccessList", "eth_getCode", "eth_getStorageAt"]
            .iter()
            .map(|method| total(&counts, method))
            .collect();
        assert_eq!(
            after, before,
            "the simulation found everything in the cache"
        );
    }

    #[tokio::test]
    async fn a_node_that_cannot_list_accesses_still_gives_a_working_state() {
        let counts = Counts::default();
        let chain = chain_on(node(Arc::clone(&counts), false).await);
        let state = chain.pin_for(1, &transaction()).await.unwrap();
        let read = tokio::task::spawn_blocking(move || state.account(LISTED))
            .await
            .unwrap();
        assert!(read.is_ok());
        // Sender, target and coinbase were still warmed, and the listed one is read on demand.
        assert_eq!(total(&counts, "eth_getCode"), 4);
    }
}

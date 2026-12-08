//! A `ChainSource` that replays recorded chain data. It backs the tests and the no-key
//! fixture mode, so the watcher runs without any provider account.

use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard, PoisonError};

use alloy_primitives::{Address, B256, Bytes, keccak256};
use serde::Deserialize;

use crate::error::SourceError;
use crate::source::{ChainSource, LogQuery, TxInfo};
use crate::types::{ChainId, RawLog};

/// Seconds between fixture blocks unless a chain lists its own times.
pub const FIXTURE_BLOCK_SECS: u64 = 12;
const FIXTURE_EPOCH: u64 = 1_700_000_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FixtureCall {
    pub to: Address,
    pub data: Bytes,
    pub returns: Bytes,
    /// The block the answer is for. `None` answers a call at the head and any block with no
    /// answer of its own.
    #[serde(default)]
    pub block: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FixtureStorage {
    pub address: Address,
    pub slot: B256,
    pub block: u64,
    pub value: B256,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FixtureChain {
    pub chain_id: ChainId,
    pub head: u64,
    /// Largest block span a single `logs` call accepts, like a provider limit.
    pub max_log_range: u64,
    /// Overrides the derived hash of a block; used to stage reorgs.
    #[serde(default)]
    pub block_hashes: HashMap<u64, B256>,
    /// Overrides the derived time of a block.
    #[serde(default)]
    pub block_times: HashMap<u64, u64>,
    #[serde(default)]
    pub logs: Vec<RawLog>,
    #[serde(default)]
    pub calls: Vec<FixtureCall>,
    #[serde(default)]
    pub storage: Vec<FixtureStorage>,
    /// Transactions by hash. One that is missing is unknown to the chain.
    #[serde(default)]
    pub transactions: HashMap<B256, TxInfo>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct FixtureFile {
    chains: Vec<FixtureChain>,
}

#[derive(Debug)]
pub struct FixtureSource {
    chains: Mutex<HashMap<ChainId, FixtureChain>>,
    queries: Mutex<Vec<(ChainId, LogQuery)>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Stable stand-in for a block hash, so fixtures only list the blocks that matter.
pub fn derived_block_hash(chain_id: ChainId, number: u64) -> B256 {
    let mut preimage = Vec::with_capacity(16);
    preimage.extend_from_slice(&chain_id.to_be_bytes());
    preimage.extend_from_slice(&number.to_be_bytes());
    keccak256(preimage)
}

impl FixtureSource {
    pub fn new(chains: Vec<FixtureChain>) -> Self {
        let map = chains.into_iter().map(|c| (c.chain_id, c)).collect();
        Self {
            chains: Mutex::new(map),
            queries: Mutex::new(Vec::new()),
        }
    }

    pub fn from_json(json: &[u8]) -> Result<Self, SourceError> {
        let file: FixtureFile = serde_json::from_slice(json).map_err(|_| SourceError::Malformed)?;
        Ok(Self::new(file.chains))
    }

    pub fn set_head(&self, chain_id: ChainId, head: u64) {
        if let Some(chain) = lock(&self.chains).get_mut(&chain_id) {
            chain.head = head;
        }
    }

    pub fn set_block_hash(&self, chain_id: ChainId, number: u64, hash: B256) {
        if let Some(chain) = lock(&self.chains).get_mut(&chain_id) {
            chain.block_hashes.insert(number, hash);
        }
    }

    pub fn push_log(&self, chain_id: ChainId, log: RawLog) {
        if let Some(chain) = lock(&self.chains).get_mut(&chain_id) {
            chain.logs.push(log);
        }
    }

    pub fn push_call(&self, chain_id: ChainId, call: FixtureCall) {
        if let Some(chain) = lock(&self.chains).get_mut(&chain_id) {
            chain.calls.push(call);
        }
    }

    pub fn set_transaction(&self, chain_id: ChainId, hash: B256, info: TxInfo) {
        if let Some(chain) = lock(&self.chains).get_mut(&chain_id) {
            chain.transactions.insert(hash, info);
        }
    }

    pub fn push_storage(&self, chain_id: ChainId, entry: FixtureStorage) {
        if let Some(chain) = lock(&self.chains).get_mut(&chain_id) {
            chain.storage.push(entry);
        }
    }

    /// Every `logs` request seen so far, in order.
    pub fn queries(&self) -> Vec<(ChainId, LogQuery)> {
        lock(&self.queries).clone()
    }
}

impl ChainSource for FixtureSource {
    async fn chain_head(&self, chain_id: ChainId) -> Result<u64, SourceError> {
        lock(&self.chains)
            .get(&chain_id)
            .map(|c| c.head)
            .ok_or(SourceError::UnknownChain(chain_id))
    }

    async fn block_hash(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> Result<Option<B256>, SourceError> {
        let chains = lock(&self.chains);
        let chain = chains
            .get(&chain_id)
            .ok_or(SourceError::UnknownChain(chain_id))?;
        if number > chain.head {
            return Ok(None);
        }
        Ok(Some(
            chain
                .block_hashes
                .get(&number)
                .copied()
                .unwrap_or_else(|| derived_block_hash(chain_id, number)),
        ))
    }

    async fn logs(&self, chain_id: ChainId, query: &LogQuery) -> Result<Vec<RawLog>, SourceError> {
        lock(&self.queries).push((chain_id, query.clone()));
        let chains = lock(&self.chains);
        let chain = chains
            .get(&chain_id)
            .ok_or(SourceError::UnknownChain(chain_id))?;
        if query.span() > chain.max_log_range {
            return Err(SourceError::RangeTooLarge);
        }
        let mut found: Vec<RawLog> = chain
            .logs
            .iter()
            .filter(|l| (query.from_block..=query.to_block).contains(&l.block_number))
            .filter(|l| query.addresses.is_empty() || query.addresses.contains(&l.address))
            .filter(|l| l.topics.first().is_some_and(|t| query.topic0.contains(t)))
            .cloned()
            .collect();
        found.sort_by_key(|l| (l.block_number, l.log_index));
        Ok(found)
    }

    async fn call(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
    ) -> Result<Bytes, SourceError> {
        let chains = lock(&self.chains);
        let chain = chains
            .get(&chain_id)
            .ok_or(SourceError::UnknownChain(chain_id))?;
        chain
            .calls
            .iter()
            .find(|c| c.block.is_none() && c.to == to && c.data == data)
            .map(|c| c.returns.clone())
            .ok_or(SourceError::Rejected)
    }

    async fn call_at(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> Result<Bytes, SourceError> {
        let chains = lock(&self.chains);
        let chain = chains
            .get(&chain_id)
            .ok_or(SourceError::UnknownChain(chain_id))?;
        let matching = || chain.calls.iter().filter(|c| c.to == to && c.data == data);
        matching()
            .find(|c| c.block == Some(block))
            .or_else(|| matching().find(|c| c.block.is_none()))
            .map(|c| c.returns.clone())
            .ok_or(SourceError::Rejected)
    }

    async fn storage_at(
        &self,
        chain_id: ChainId,
        address: Address,
        slot: B256,
        block: u64,
    ) -> Result<B256, SourceError> {
        let chains = lock(&self.chains);
        let chain = chains
            .get(&chain_id)
            .ok_or(SourceError::UnknownChain(chain_id))?;
        Ok(chain
            .storage
            .iter()
            .find(|s| s.address == address && s.slot == slot && s.block == block)
            .map_or(B256::ZERO, |s| s.value))
    }

    async fn block_timestamp(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> Result<Option<u64>, SourceError> {
        let chains = lock(&self.chains);
        let chain = chains
            .get(&chain_id)
            .ok_or(SourceError::UnknownChain(chain_id))?;
        if number > chain.head {
            return Ok(None);
        }
        Ok(Some(chain.block_times.get(&number).copied().unwrap_or(
            FIXTURE_EPOCH.saturating_add(number.saturating_mul(FIXTURE_BLOCK_SECS)),
        )))
    }

    async fn transaction(
        &self,
        chain_id: ChainId,
        hash: B256,
    ) -> Result<Option<TxInfo>, SourceError> {
        let chains = lock(&self.chains);
        let chain = chains
            .get(&chain_id)
            .ok_or(SourceError::UnknownChain(chain_id))?;
        Ok(chain.transactions.get(&hash).copied())
    }
}

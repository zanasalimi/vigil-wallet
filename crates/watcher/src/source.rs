use std::future::Future;

use alloy_primitives::{Address, B256, Bytes};

use crate::error::SourceError;
use crate::types::{ChainId, RawLog};

/// Inclusive block range with an optional emitter filter and a topic0 filter.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogQuery {
    pub from_block: u64,
    pub to_block: u64,
    /// Empty means any emitter.
    pub addresses: Vec<Address>,
    pub topic0: Vec<B256>,
}

impl LogQuery {
    pub fn span(&self) -> u64 {
        self.to_block
            .saturating_sub(self.from_block)
            .saturating_add(1)
    }
}

/// Who sent a transaction and which account it called. `to` is `None` for a deployment.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
pub struct TxInfo {
    pub from: Address,
    pub to: Option<Address>,
}

pub trait ChainSource: Send + Sync {
    fn chain_head(
        &self,
        chain_id: ChainId,
    ) -> impl Future<Output = Result<u64, SourceError>> + Send;

    /// `None` when the chain has no block at that height.
    fn block_hash(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> impl Future<Output = Result<Option<B256>, SourceError>> + Send;

    /// Logs in `(block, log_index)` order. Fails with `RangeTooLarge` instead of truncating.
    fn logs(
        &self,
        chain_id: ChainId,
        query: &LogQuery,
    ) -> impl Future<Output = Result<Vec<RawLog>, SourceError>> + Send;

    fn call(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
    ) -> impl Future<Output = Result<Bytes, SourceError>> + Send;

    /// A read-only call executed at block `block`.
    fn call_at(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> impl Future<Output = Result<Bytes, SourceError>> + Send;

    /// One storage word at block `block`.
    fn storage_at(
        &self,
        chain_id: ChainId,
        address: Address,
        slot: B256,
        block: u64,
    ) -> impl Future<Output = Result<B256, SourceError>> + Send;

    /// Unix seconds of a block; `None` when the chain has no block at that height.
    fn block_timestamp(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> impl Future<Output = Result<Option<u64>, SourceError>> + Send;

    /// The sender and the top-level target of a mined transaction.
    fn transaction(
        &self,
        chain_id: ChainId,
        hash: B256,
    ) -> impl Future<Output = Result<Option<TxInfo>, SourceError>> + Send;
}

/// Uses `primary` and falls back to `fallback` when the primary is unavailable.
///
/// A range or result-size rejection is not a fallback case: the fallback would reject it too,
/// and the caller needs to shrink the range.
#[derive(Debug)]
pub struct FallbackSource<P, F> {
    primary: P,
    fallback: F,
}

impl<P, F> FallbackSource<P, F> {
    pub fn new(primary: P, fallback: F) -> Self {
        Self { primary, fallback }
    }
}

fn should_fall_back(error: &SourceError) -> bool {
    !matches!(
        error,
        SourceError::RangeTooLarge | SourceError::UnknownChain(_)
    )
}

/// A chain with no fallback endpoint answers as unknown there; the primary's own failure is the
/// one worth reporting.
fn keep_primary<T>(
    primary: SourceError,
    fallback: Result<T, SourceError>,
) -> Result<T, SourceError> {
    match fallback {
        Err(SourceError::UnknownChain(_)) => Err(primary),
        other => other,
    }
}

impl<P: ChainSource, F: ChainSource> ChainSource for FallbackSource<P, F> {
    async fn chain_head(&self, chain_id: ChainId) -> Result<u64, SourceError> {
        match self.primary.chain_head(chain_id).await {
            Err(e) if should_fall_back(&e) => {
                keep_primary(e, self.fallback.chain_head(chain_id).await)
            }
            other => other,
        }
    }

    async fn block_hash(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> Result<Option<B256>, SourceError> {
        match self.primary.block_hash(chain_id, number).await {
            Err(e) if should_fall_back(&e) => {
                keep_primary(e, self.fallback.block_hash(chain_id, number).await)
            }
            other => other,
        }
    }

    async fn logs(&self, chain_id: ChainId, query: &LogQuery) -> Result<Vec<RawLog>, SourceError> {
        match self.primary.logs(chain_id, query).await {
            Err(e) if should_fall_back(&e) => {
                keep_primary(e, self.fallback.logs(chain_id, query).await)
            }
            other => other,
        }
    }

    async fn call(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
    ) -> Result<Bytes, SourceError> {
        match self.primary.call(chain_id, to, data.clone()).await {
            Err(e) if should_fall_back(&e) => {
                keep_primary(e, self.fallback.call(chain_id, to, data).await)
            }
            other => other,
        }
    }

    async fn call_at(
        &self,
        chain_id: ChainId,
        to: Address,
        data: Bytes,
        block: u64,
    ) -> Result<Bytes, SourceError> {
        match self
            .primary
            .call_at(chain_id, to, data.clone(), block)
            .await
        {
            Err(e) if should_fall_back(&e) => {
                keep_primary(e, self.fallback.call_at(chain_id, to, data, block).await)
            }
            other => other,
        }
    }

    async fn storage_at(
        &self,
        chain_id: ChainId,
        address: Address,
        slot: B256,
        block: u64,
    ) -> Result<B256, SourceError> {
        match self
            .primary
            .storage_at(chain_id, address, slot, block)
            .await
        {
            Err(e) if should_fall_back(&e) => keep_primary(
                e,
                self.fallback
                    .storage_at(chain_id, address, slot, block)
                    .await,
            ),
            other => other,
        }
    }

    async fn block_timestamp(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> Result<Option<u64>, SourceError> {
        match self.primary.block_timestamp(chain_id, number).await {
            Err(e) if should_fall_back(&e) => {
                keep_primary(e, self.fallback.block_timestamp(chain_id, number).await)
            }
            other => other,
        }
    }

    async fn transaction(
        &self,
        chain_id: ChainId,
        hash: B256,
    ) -> Result<Option<TxInfo>, SourceError> {
        match self.primary.transaction(chain_id, hash).await {
            Err(e) if should_fall_back(&e) => {
                keep_primary(e, self.fallback.transaction(chain_id, hash).await)
            }
            other => other,
        }
    }
}

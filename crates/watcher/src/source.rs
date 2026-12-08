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

impl<P: ChainSource, F: ChainSource> ChainSource for FallbackSource<P, F> {
    async fn chain_head(&self, chain_id: ChainId) -> Result<u64, SourceError> {
        match self.primary.chain_head(chain_id).await {
            Err(e) if should_fall_back(&e) => self.fallback.chain_head(chain_id).await,
            other => other,
        }
    }

    async fn block_hash(
        &self,
        chain_id: ChainId,
        number: u64,
    ) -> Result<Option<B256>, SourceError> {
        match self.primary.block_hash(chain_id, number).await {
            Err(e) if should_fall_back(&e) => self.fallback.block_hash(chain_id, number).await,
            other => other,
        }
    }

    async fn logs(&self, chain_id: ChainId, query: &LogQuery) -> Result<Vec<RawLog>, SourceError> {
        match self.primary.logs(chain_id, query).await {
            Err(e) if should_fall_back(&e) => self.fallback.logs(chain_id, query).await,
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
            Err(e) if should_fall_back(&e) => self.fallback.call(chain_id, to, data).await,
            other => other,
        }
    }
}

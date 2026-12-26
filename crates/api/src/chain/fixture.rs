//! A recorded chain for tests and fixture mode: canned head, logs and call results, and
//! simulator fixtures as pinned state.

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use alloy_primitives::{Address, B256, Bytes};
use vigil_simulator::Fixture;

use super::{BoxFuture, Chain, ChainError, ChainLog, LogFilter, PinnedState};

#[derive(Debug, Clone, Default)]
pub struct FixtureChain {
    heads: HashMap<u64, u64>,
    logs: HashMap<u64, Vec<ChainLog>>,
    calls: HashMap<(u64, Address, Bytes), Bytes>,
    states: HashMap<u64, Fixture>,
    /// Code and the block it first appears in.
    code: HashMap<(u64, Address), (u64, Bytes)>,
    storage: HashMap<(u64, Address, B256), B256>,
    senders: HashMap<(u64, B256), Address>,
    /// Genesis time and seconds per block, so block N is at `genesis + N * step`.
    clocks: HashMap<u64, (u64, u64)>,
    /// Chains whose reads fail as an unreachable node would.
    down: Vec<u64>,
    /// The first block each chain still keeps, as a pruned node does.
    earliest: HashMap<u64, u64>,
    /// How many block times were asked for, shared by clones.
    block_times_read: Arc<AtomicUsize>,
}

impl FixtureChain {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_head(mut self, chain_id: u64, head: u64) -> Self {
        self.heads.insert(chain_id, head);
        self
    }

    #[must_use]
    pub fn with_logs(mut self, chain_id: u64, logs: Vec<ChainLog>) -> Self {
        self.logs.insert(chain_id, logs);
        self
    }

    #[must_use]
    pub fn with_sender(mut self, chain_id: u64, hash: B256, sender: Address) -> Self {
        self.senders.insert((chain_id, hash), sender);
        self
    }
    #[must_use]
    pub fn with_call(mut self, chain_id: u64, to: Address, data: Bytes, result: Bytes) -> Self {
        self.calls.insert((chain_id, to, data), result);
        self
    }

    #[must_use]
    pub fn with_state(mut self, chain_id: u64, state: Fixture) -> Self {
        self.states.insert(chain_id, state);
        self
    }

    /// Gives `address` code from block `since` on.
    #[must_use]
    pub fn with_code(mut self, chain_id: u64, address: Address, since: u64, code: Bytes) -> Self {
        self.code.insert((chain_id, address), (since, code));
        self
    }

    #[must_use]
    pub fn with_storage(
        mut self,
        chain_id: u64,
        address: Address,
        slot: B256,
        value: B256,
    ) -> Self {
        self.storage.insert((chain_id, address, slot), value);
        self
    }

    #[must_use]
    pub fn with_clock(mut self, chain_id: u64, genesis: u64, secs_per_block: u64) -> Self {
        self.clocks.insert(chain_id, (genesis, secs_per_block));
        self
    }

    /// Blocks below `block` are refused, as a node that pruned them refuses them.
    #[must_use]
    pub fn pruned_below(mut self, chain_id: u64, block: u64) -> Self {
        self.earliest.insert(chain_id, block);
        self
    }

    /// How many block times have been asked for so far.
    pub fn block_times_read(&self) -> usize {
        self.block_times_read.load(Ordering::Relaxed)
    }

    #[must_use]
    pub fn down(mut self, chain_id: u64) -> Self {
        self.down.push(chain_id);
        self
    }

    fn check(&self, chain_id: u64) -> Result<(), ChainError> {
        if self.down.contains(&chain_id) {
            Err(ChainError::Unavailable)
        } else {
            Ok(())
        }
    }
}

impl Chain for FixtureChain {
    fn head(&self, chain_id: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            self.heads
                .get(&chain_id)
                .copied()
                .ok_or(ChainError::UnsupportedChain)
        })
    }

    fn logs(
        &self,
        chain_id: u64,
        filter: LogFilter,
    ) -> BoxFuture<'_, Result<Vec<ChainLog>, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            let all = self
                .logs
                .get(&chain_id)
                .map(Vec::as_slice)
                .unwrap_or_default();
            Ok(all
                .iter()
                .filter(|log| {
                    (filter.from_block..=filter.to_block).contains(&log.block_number)
                        && (filter.addresses.is_empty() || filter.addresses.contains(&log.address))
                        && log.topics.first().is_some_and(|topic| {
                            filter.topic0.is_empty() || filter.topic0.contains(topic)
                        })
                        && filter
                            .topic1
                            .is_none_or(|owner| log.topics.get(1) == Some(&owner))
                })
                .cloned()
                .collect())
        })
    }

    fn call(
        &self,
        chain_id: u64,
        to: Address,
        data: Bytes,
        _block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            self.calls
                .get(&(chain_id, to, data))
                .cloned()
                .ok_or(ChainError::Rejected)
        })
    }

    fn code(
        &self,
        chain_id: u64,
        address: Address,
        block: u64,
    ) -> BoxFuture<'_, Result<Bytes, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            Ok(match self.code.get(&(chain_id, address)) {
                Some((since, code)) if block >= *since => code.clone(),
                _ => Bytes::new(),
            })
        })
    }

    fn storage(
        &self,
        chain_id: u64,
        address: Address,
        slot: B256,
        _block: u64,
    ) -> BoxFuture<'_, Result<B256, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            Ok(self
                .storage
                .get(&(chain_id, address, slot))
                .copied()
                .unwrap_or_default())
        })
    }

    fn block_time(&self, chain_id: u64, block: u64) -> BoxFuture<'_, Result<u64, ChainError>> {
        Box::pin(async move {
            self.block_times_read.fetch_add(1, Ordering::Relaxed);
            self.check(chain_id)?;
            let (genesis, step) = self
                .clocks
                .get(&chain_id)
                .copied()
                .ok_or(ChainError::UnsupportedChain)?;
            if self
                .earliest
                .get(&chain_id)
                .is_some_and(|first| block < *first)
            {
                return Err(ChainError::Rejected);
            }
            Ok(genesis + block * step)
        })
    }

    fn transaction_sender(
        &self,
        chain_id: u64,
        hash: B256,
    ) -> BoxFuture<'_, Result<Option<Address>, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            Ok(self.senders.get(&(chain_id, hash)).copied())
        })
    }

    fn pin(&self, chain_id: u64) -> BoxFuture<'_, Result<PinnedState, ChainError>> {
        Box::pin(async move {
            self.check(chain_id)?;
            let state = self
                .states
                .get(&chain_id)
                .ok_or(ChainError::UnsupportedChain)?;
            Ok(Box::new(state.clone()) as PinnedState)
        })
    }
}

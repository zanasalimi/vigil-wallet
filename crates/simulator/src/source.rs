use std::cell::Cell;

use alloy_primitives::{Address, B256, Bytes, U256};
use revm::bytecode::Bytecode;
use revm::database_interface::{DBErrorMarker, DatabaseRef};
use revm::state::AccountInfo;

/// Block environment the transaction is executed in, as reported by the state source.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BlockContext {
    pub number: u64,
    pub timestamp: u64,
    /// The base fee of the block the transaction would land in, which is not the head's.
    pub basefee: u64,
    pub coinbase: Address,
    pub prevrandao: B256,
    pub gas_limit: u64,
    pub excess_blob_gas: u64,
    /// Price of one unit of blob gas, as the block header's excess implies.
    pub blob_gasprice: u128,
}

/// Base fee of the block after one with `base_fee`, `gas_used` and `gas_limit` (EIP-1559,
/// elasticity 2 and change denominator 8).
pub fn next_base_fee(base_fee: u64, gas_used: u64, gas_limit: u64) -> u64 {
    let target = gas_limit / 2;
    if target == 0 || gas_used == target {
        return base_fee;
    }
    let base = u128::from(base_fee);
    let target = u128::from(target);
    let used = u128::from(gas_used);
    let next = if used > target {
        base + (base * (used - target) / target / 8).max(1)
    } else {
        base - base * (target - used) / target / 8
    };
    u64::try_from(next).unwrap_or(u64::MAX)
}

/// Price of blob gas for a block with `excess_blob_gas` (EIP-4844) under the Prague update
/// fraction. A later fork that changes the fraction moves the price by a few percent, and a
/// contract that reads it is reported either way.
pub fn blob_base_fee(excess_blob_gas: u64) -> u128 {
    revm::context_interface::block::calc_blob_gasprice(
        excess_blob_gas,
        revm::primitives::eip4844::BLOB_BASE_FEE_UPDATE_FRACTION_PRAGUE,
    )
}

/// Account as it exists before the transaction. `code` is empty for externally owned accounts.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountState {
    pub balance: U256,
    pub nonce: u64,
    pub code: Bytes,
}

/// Why a state source could not answer. Variants carry no addresses or values so they are
/// safe to log.
#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
#[non_exhaustive]
pub enum StateError {
    /// The value was not captured when the state was recorded.
    #[error("state outside the recorded set was requested")]
    NotRecorded,
    /// The backing node could not be reached or returned an unusable answer.
    #[error("state source unavailable")]
    Unavailable,
}

/// Read-only view of chain state at one block. The simulator never writes through it.
///
/// Implementations are expected to answer for a single fixed block, so every read during
/// one simulation observes the same state.
pub trait StateSource {
    fn chain_id(&self) -> u64;
    fn block(&self) -> BlockContext;
    /// `None` means the account does not exist.
    fn account(&self, address: Address) -> Result<Option<AccountState>, StateError>;
    fn storage(&self, address: Address, slot: U256) -> Result<U256, StateError>;
    fn block_hash(&self, number: u64) -> Result<B256, StateError>;
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum DbError {
    #[error(transparent)]
    Source(StateError),
    #[error("state read budget exhausted")]
    ReadLimit,
    #[error("state source returned malformed data")]
    Malformed,
}

impl DBErrorMarker for DbError {}

/// Adapts a [`StateSource`] to revm and counts reads, so a transaction that touches an
/// unbounded amount of state cannot turn one simulation into thousands of node requests.
pub(crate) struct SourceDb<'a> {
    source: &'a dyn StateSource,
    reads: Cell<u64>,
    max_reads: u64,
}

impl<'a> SourceDb<'a> {
    pub(crate) fn new(source: &'a dyn StateSource, max_reads: u64) -> Self {
        Self {
            source,
            reads: Cell::new(0),
            max_reads,
        }
    }

    fn count_read(&self) -> Result<(), DbError> {
        let reads = self.reads.get();
        if reads >= self.max_reads {
            return Err(DbError::ReadLimit);
        }
        self.reads.set(reads.saturating_add(1));
        Ok(())
    }
}

impl DatabaseRef for SourceDb<'_> {
    type Error = DbError;

    fn basic_ref(&self, address: Address) -> Result<Option<AccountInfo>, DbError> {
        self.count_read()?;
        let Some(account) = self.source.account(address).map_err(DbError::Source)? else {
            return Ok(None);
        };
        let code = Bytecode::new_raw_checked(account.code).map_err(|_| DbError::Malformed)?;
        Ok(Some(AccountInfo {
            balance: account.balance,
            nonce: account.nonce,
            code_hash: code.hash_slow(),
            code: Some(code),
            ..AccountInfo::default()
        }))
    }

    // Code always arrives with the account in `basic_ref` and the cache keeps it by hash, so
    // a lookup by an unknown hash means the source contradicted itself.
    fn code_by_hash_ref(&self, _code_hash: B256) -> Result<Bytecode, DbError> {
        Err(DbError::Malformed)
    }

    fn storage_ref(&self, address: Address, slot: U256) -> Result<U256, DbError> {
        self.count_read()?;
        self.source.storage(address, slot).map_err(DbError::Source)
    }

    fn block_hash_ref(&self, number: u64) -> Result<B256, DbError> {
        self.count_read()?;
        self.source.block_hash(number).map_err(DbError::Source)
    }
}

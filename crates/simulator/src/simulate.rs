use std::collections::BTreeMap;

use alloy_primitives::{Address, B256, Bytes, TxKind, U256, b256};
use revm::context::result::{
    EVMError, ExecResultAndState, ExecutionResult, HaltReason, InvalidHeader, InvalidTransaction,
    OutOfGasError,
};
use revm::context::{BlockEnv, CfgEnv, Context, TxEnv};
use revm::context_interface::block::BlobExcessGasAndPrice;
use revm::context_interface::transaction::{AccessList, AccessListItem};
use revm::database::CacheDB;
use revm::primitives::hardfork::SpecId;
use revm::state::EvmState;
use revm::{Database, DatabaseCommit, ExecuteEvm, InspectEvm, MainBuilder, MainContext};

use crate::guard::Guard;
use crate::outcome::{
    Halt, NativeChange, ProxyImplementation, SenderBalanceCheck, Simulation, Status, decode_revert,
};
use crate::source::{BlockContext, DbError, SourceDb, StateError, StateSource};
use crate::tokens::{self, BalanceQuery, TokenEffects};

/// `bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)`.
pub const EIP1967_IMPLEMENTATION_SLOT: B256 =
    b256!("360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc");

/// Gas for each `balanceOf` read. Honest tokens need a few thousand.
const BALANCE_CALL_GAS: u64 = 200_000;

/// The transaction to simulate, as the wallet would sign it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Transaction {
    pub from: Address,
    /// `None` deploys a contract.
    pub to: Option<Address>,
    pub value: U256,
    pub data: Bytes,
    pub gas_limit: u64,
    pub chain_id: u64,
    /// `gasPrice` for a legacy or access-list transaction, `maxFeePerGas` otherwise.
    pub max_fee_per_gas: u128,
    /// `None` for a transaction with a single gas price.
    pub max_priority_fee_per_gas: Option<u128>,
    /// Warm entries the signed bytes list; they change the gas the chain charges.
    pub access_list: Vec<AccessListItem>,
}

impl Transaction {
    /// What the sender pays per gas in a block with `basefee`.
    fn effective_gas_price(&self, basefee: u64) -> u128 {
        match self.max_priority_fee_per_gas {
            Some(tip) => self
                .max_fee_per_gas
                .min(u128::from(basefee).saturating_add(tip)),
            None => self.max_fee_per_gas,
        }
    }
}

/// Hard limits that bound the cost of one simulation.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Config {
    pub spec: SpecId,
    /// Transactions asking for more gas are rejected, not clamped.
    pub max_gas: u64,
    /// Instructions executed across all frames. Bounds wall-clock time independently of
    /// gas pricing.
    pub max_steps: u64,
    /// Bytes of EVM memory.
    pub memory_limit: u64,
    pub max_calldata_bytes: usize,
    /// Accounts, storage slots and block hashes fetched from the state source.
    pub max_state_reads: u64,
    /// Tokens whose sender balance is checked with `balanceOf`; the rest are unverifiable.
    pub max_balance_checks: usize,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            spec: SpecId::OSAKA,
            // The EIP-7825 per-transaction cap.
            max_gas: 1 << 24,
            max_steps: 4_000_000,
            memory_limit: 32 * 1024 * 1024,
            max_calldata_bytes: 128 * 1024,
            max_state_reads: 5_000,
            max_balance_checks: 32,
        }
    }
}

/// Why no simulation result could be produced. Messages carry no addresses or calldata.
#[derive(Debug, thiserror::Error)]
#[non_exhaustive]
pub enum SimulationError {
    #[error("transaction chain ID does not match the state source")]
    ChainMismatch,
    #[error("calldata exceeds the size limit")]
    CalldataTooLarge,
    #[error("gas limit exceeds the simulation cap")]
    GasLimitAboveCap,
    #[error(transparent)]
    State(#[from] StateError),
    #[error("state read budget exhausted")]
    StateReadLimit,
    #[error("state source returned malformed data")]
    MalformedState,
    #[error("transaction is not executable: {0}")]
    InvalidTransaction(InvalidTransaction),
    #[error("block environment is invalid: {0}")]
    InvalidBlock(InvalidHeader),
    #[error("token amounts overflow 256 bits")]
    AmountOverflow,
    #[error("execution failed: {0}")]
    Execution(String),
}

impl From<DbError> for SimulationError {
    fn from(error: DbError) -> Self {
        match error {
            DbError::Source(error) => Self::State(error),
            DbError::ReadLimit => Self::StateReadLimit,
            DbError::Malformed => Self::MalformedState,
        }
    }
}

impl From<EVMError<DbError>> for SimulationError {
    fn from(error: EVMError<DbError>) -> Self {
        match error {
            EVMError::Database(error) => error.into(),
            EVMError::Transaction(error) => Self::InvalidTransaction(error),
            EVMError::Header(error) => Self::InvalidBlock(error),
            other => Self::Execution(other.to_string()),
        }
    }
}

type Db<'a> = CacheDB<SourceDb<'a>>;

/// Executes `tx` on top of the state `source` reports, without committing anything.
pub fn simulate(
    source: &dyn StateSource,
    tx: &Transaction,
    config: &Config,
) -> Result<Simulation, SimulationError> {
    if tx.chain_id != source.chain_id() {
        return Err(SimulationError::ChainMismatch);
    }
    if tx.data.len() > config.max_calldata_bytes {
        return Err(SimulationError::CalldataTooLarge);
    }
    if tx.gas_limit > config.max_gas {
        return Err(SimulationError::GasLimitAboveCap);
    }

    let block = source.block();
    let block_env = block_env(&block);
    let cfg = cfg_env(tx.chain_id, config);
    let mut db = CacheDB::new(SourceDb::new(source, config.max_state_reads));
    let mut guard = Guard::new(config.max_steps);

    // Priced with the transaction's own fees so GASPRICE reads as it would on chain and the
    // sender must afford the cap, as it must when the transaction is included.
    let price = tx.effective_gas_price(block.basefee);
    let tx_env = TxEnv::builder()
        .caller(tx.from)
        .kind(tx.to.map_or(TxKind::Create, TxKind::Call))
        .value(tx.value)
        .data(tx.data.clone())
        .gas_limit(tx.gas_limit)
        .gas_price(tx.max_fee_per_gas)
        .gas_priority_fee(tx.max_priority_fee_per_gas)
        .access_list(AccessList::from(tx.access_list.clone()))
        .chain_id(Some(tx.chain_id))
        .build()
        .map_err(|error| SimulationError::Execution(format!("{error:?}")))?;

    let ExecResultAndState { result, state } = Context::mainnet()
        .with_db(&mut db)
        .with_block(block_env.clone())
        .with_cfg(cfg.clone())
        .build_mainnet_with_inspector(&mut guard)
        .inspect_tx(tx_env)?;

    let gas_used = result.tx_gas_used();
    let fee = U256::from(gas_used) * U256::from(price);
    let status = match guard.aborted() {
        Some(halt) => Status::Halted(halt),
        None => status(&result),
    };
    let native_changes = native_changes(&mut db, &state)?;
    let proxies = proxies(&mut db, &state)?;
    let TokenEffects { flows, approvals } = match (&status, result) {
        (Status::Success, ExecutionResult::Success { logs, .. }) => tokens::token_effects(&logs)?,
        _ => TokenEffects::default(),
    };

    let queries = tokens::sender_queries(&flows, tx.from)?;
    let checked = queries.len().min(config.max_balance_checks);
    let view = ViewCall {
        block_env,
        cfg,
        owner: tx.from,
        chain_id: tx.chain_id,
    };
    let mut before = Vec::with_capacity(checked);
    for query in queries.iter().take(checked) {
        before.push(view.balance(&mut db, query)?);
    }
    db.commit(state);
    let mut sender_balances = Vec::with_capacity(queries.len());
    for (index, query) in queries.iter().enumerate() {
        let (before, after) = match before.get(index) {
            Some(before) => (*before, view.balance(&mut db, query)?),
            None => (None, None),
        };
        sender_balances.push(SenderBalanceCheck {
            token: query.token,
            standard: query.standard,
            id: query.id,
            before,
            after,
            verdict: tokens::verdict(before, after, query.received, query.sent),
        });
    }

    Ok(Simulation {
        block_number: block.number,
        status,
        gas_used,
        fee,
        native_changes,
        token_flows: flows,
        sender_balances,
        approvals,
        env_reads: guard.into_env_reads(),
        proxies,
    })
}

fn block_env(block: &BlockContext) -> BlockEnv {
    BlockEnv {
        number: U256::from(block.number),
        beneficiary: block.coinbase,
        timestamp: U256::from(block.timestamp),
        gas_limit: block.gas_limit,
        basefee: block.basefee,
        difficulty: U256::ZERO,
        prevrandao: Some(block.prevrandao),
        blob_excess_gas_and_price: Some(BlobExcessGasAndPrice {
            excess_blob_gas: block.excess_blob_gas,
            blob_gasprice: block.blob_gasprice,
        }),
        ..BlockEnv::default()
    }
}

fn cfg_env(chain_id: u64, config: &Config) -> CfgEnv {
    let mut cfg = CfgEnv::new_with_spec(config.spec);
    cfg.chain_id = chain_id;
    cfg.memory_limit = config.memory_limit;
    // The signed nonce is not part of the request; the chain enforces it at inclusion.
    cfg.disable_nonce_check = true;
    cfg
}

fn status(result: &ExecutionResult) -> Status {
    match result {
        ExecutionResult::Success { .. } => Status::Success,
        ExecutionResult::Revert { output, .. } => Status::Reverted(decode_revert(output)),
        ExecutionResult::Halt { reason, .. } => Status::Halted(match reason {
            HaltReason::OutOfGas(OutOfGasError::MemoryLimit) => Halt::MemoryLimit,
            HaltReason::OutOfGas(_) => Halt::OutOfGas,
            _ => Halt::Other,
        }),
    }
}

/// The cache still holds pre-transaction state here: execution results live in `state`
/// until committed.
fn native_changes(db: &mut Db<'_>, state: &EvmState) -> Result<Vec<NativeChange>, SimulationError> {
    let mut changes = BTreeMap::new();
    for (address, account) in state {
        let before = db
            .basic(*address)?
            .map(|info| info.balance)
            .unwrap_or_default();
        let after = account.info.balance;
        if before != after {
            changes.insert(
                *address,
                NativeChange {
                    account: *address,
                    before,
                    after,
                },
            );
        }
    }
    Ok(changes.into_values().collect())
}

/// Records the implementation slot of every pre-existing contract the transaction loaded,
/// so the value can be re-checked against the chain right before submission.
fn proxies(db: &mut Db<'_>, state: &EvmState) -> Result<Vec<ProxyImplementation>, SimulationError> {
    let mut addresses: Vec<Address> = state.keys().copied().collect();
    addresses.sort_unstable();
    let mut proxies = Vec::new();
    for address in addresses {
        let has_code = db
            .basic(address)?
            .and_then(|info| info.code)
            .is_some_and(|code| !code.is_empty());
        if !has_code {
            continue;
        }
        let word = db.storage(address, EIP1967_IMPLEMENTATION_SLOT.into())?;
        if !word.is_zero() {
            proxies.push(ProxyImplementation {
                proxy: address,
                implementation: word.into(),
            });
        }
    }
    Ok(proxies)
}

struct ViewCall {
    block_env: BlockEnv,
    cfg: CfgEnv,
    owner: Address,
    chain_id: u64,
}

impl ViewCall {
    /// `None` when the token does not answer `balanceOf` with a word.
    fn balance(
        &self,
        db: &mut Db<'_>,
        query: &BalanceQuery,
    ) -> Result<Option<U256>, SimulationError> {
        // A zero base fee lets the read run unpriced; it never reaches the chain.
        let block = BlockEnv {
            basefee: 0,
            ..self.block_env.clone()
        };
        let tx = TxEnv::builder()
            .caller(self.owner)
            .call(query.token)
            .data(query.calldata(self.owner))
            .gas_limit(BALANCE_CALL_GAS)
            .gas_price(0)
            .chain_id(Some(self.chain_id))
            .build()
            .map_err(|error| SimulationError::Execution(format!("{error:?}")))?;
        let outcome = Context::mainnet()
            .with_db(&mut *db)
            .with_block(block)
            .with_cfg(self.cfg.clone())
            .build_mainnet()
            .transact(tx);
        match outcome {
            Ok(ExecResultAndState {
                result: ExecutionResult::Success { output, .. },
                ..
            }) => Ok(tokens::decode_balance(output.data())),
            Ok(_) => Ok(None),
            Err(error) => Err(error.into()),
        }
    }
}

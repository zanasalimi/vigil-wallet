use std::collections::BTreeMap;

use alloy_primitives::{Address, B256, Bytes, U64, U128, U256};
use serde::Deserialize;

use crate::simulate::Transaction;
use crate::source::{AccountState, BlockContext, StateError, StateSource};

/// Recorded chain state for deterministic simulation, loaded from a fixture file.
///
/// Any read outside the recorded set is an error rather than a zero, so an incomplete
/// fixture fails loudly instead of simulating against invented state.
#[derive(Clone, Debug)]
pub struct Fixture {
    chain_id: u64,
    block: BlockContext,
    accounts: BTreeMap<Address, Option<RecordedAccount>>,
    block_hashes: BTreeMap<u64, B256>,
    transaction: Transaction,
}

#[derive(Clone, Debug)]
struct RecordedAccount {
    state: AccountState,
    storage: BTreeMap<U256, U256>,
}

#[derive(Debug, thiserror::Error)]
#[error("fixture is not valid: {0}")]
pub struct FixtureError(#[from] serde_json::Error);

impl Fixture {
    pub fn from_json(json: &str) -> Result<Self, FixtureError> {
        let doc: Document = serde_json::from_str(json)?;
        let block = BlockContext {
            number: doc.block.number.saturating_to(),
            timestamp: doc.block.timestamp.saturating_to(),
            basefee: doc.block.basefee.saturating_to(),
            coinbase: doc.block.coinbase,
            prevrandao: doc.block.prevrandao,
            gas_limit: doc.block.gas_limit.saturating_to(),
            excess_blob_gas: doc.block.excess_blob_gas.saturating_to(),
            blob_gasprice: doc.block.blob_gasprice.saturating_to(),
        };
        let accounts = doc
            .accounts
            .into_iter()
            .map(|(address, account)| {
                let account = account.map(|account| RecordedAccount {
                    state: AccountState {
                        balance: account.balance,
                        nonce: account.nonce.saturating_to(),
                        code: account.code,
                    },
                    storage: account.storage,
                });
                (address, account)
            })
            .collect();
        let block_hashes = doc
            .block_hashes
            .into_iter()
            .map(|(number, hash)| (number.saturating_to(), hash))
            .collect();
        let transaction = Transaction {
            from: doc.transaction.from,
            to: doc.transaction.to,
            value: doc.transaction.value,
            data: doc.transaction.data,
            gas_limit: doc.transaction.gas_limit.saturating_to(),
            chain_id: doc.transaction.chain_id.saturating_to(),
            max_fee_per_gas: u128::from(block.basefee),
            max_priority_fee_per_gas: None,
            access_list: Vec::new(),
        };
        Ok(Self {
            chain_id: doc.chain_id.saturating_to(),
            block,
            accounts,
            block_hashes,
            transaction,
        })
    }

    /// The transaction the state was recorded for.
    pub fn transaction(&self) -> &Transaction {
        &self.transaction
    }
}

impl StateSource for Fixture {
    fn chain_id(&self) -> u64 {
        self.chain_id
    }

    fn block(&self) -> BlockContext {
        self.block.clone()
    }

    fn account(&self, address: Address) -> Result<Option<AccountState>, StateError> {
        match self.accounts.get(&address) {
            Some(account) => Ok(account.as_ref().map(|account| account.state.clone())),
            None => Err(StateError::NotRecorded),
        }
    }

    fn storage(&self, address: Address, slot: U256) -> Result<U256, StateError> {
        match self.accounts.get(&address) {
            Some(Some(account)) => account
                .storage
                .get(&slot)
                .copied()
                .ok_or(StateError::NotRecorded),
            // A missing account has no storage.
            Some(None) => Ok(U256::ZERO),
            None => Err(StateError::NotRecorded),
        }
    }

    fn block_hash(&self, number: u64) -> Result<B256, StateError> {
        self.block_hashes
            .get(&number)
            .copied()
            .ok_or(StateError::NotRecorded)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    /// `null` records an account that was looked up and does not exist.
    accounts: BTreeMap<Address, Option<AccountDoc>>,
    block: BlockDoc,
    block_hashes: BTreeMap<U64, B256>,
    chain_id: U64,
    #[serde(rename = "recorded_at")]
    _recorded_at: String,
    #[serde(rename = "recorder")]
    _recorder: String,
    #[serde(rename = "source", default)]
    _source: Vec<String>,
    transaction: TransactionDoc,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AccountDoc {
    balance: U256,
    code: Bytes,
    nonce: U64,
    storage: BTreeMap<U256, U256>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BlockDoc {
    basefee: U64,
    blob_gasprice: U128,
    coinbase: Address,
    excess_blob_gas: U64,
    gas_limit: U64,
    number: U64,
    prevrandao: B256,
    timestamp: U64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TransactionDoc {
    chain_id: U64,
    data: Bytes,
    from: Address,
    gas_limit: U64,
    to: Option<Address>,
    value: U256,
}

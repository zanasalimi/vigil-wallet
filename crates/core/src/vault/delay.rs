//! The Zodiac Delay of a vault: the item hash, the queue and execute calls, the guardian's
//! cancel and the early release.

use alloy_primitives::{Address, B256, U256, keccak256};

use super::abi::{self, Token};
use super::safe::{MultiSendCall, Operation, SafeTx, batch_tx};
use super::{ChainCall, VaultConfig, refused};
use crate::policy::{ReasonCode, SignError};

/// A withdrawal as the Delay stores it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DelayItem {
    pub to: Address,
    pub value: U256,
    pub data: Vec<u8>,
    pub operation: Operation,
}

/// The Delay's counters and settings, read from the chain.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DelayState {
    pub tx_nonce: U256,
    pub queue_nonce: U256,
    pub cooldown: u64,
    pub expiration: u64,
    pub head_timestamp: u64,
}

/// What the Delay's `getTransactionHash` returns: `keccak256(abi.encodePacked(to, value,
/// data, operation))`.
#[must_use]
pub fn delay_item_hash(item: &DelayItem) -> B256 {
    let mut packed = Vec::with_capacity(53 + item.data.len());
    packed.extend_from_slice(item.to.as_slice());
    packed.extend_from_slice(&item.value.to_be_bytes::<32>());
    packed.extend_from_slice(&item.data);
    packed.push(item.operation.code());
    keccak256(packed)
}

/// A withdrawal may be a plain call to anyone but the vault's own contracts: a delegate call
/// runs foreign code as the Safe, and a call to the Safe or the Delay would change the vault.
fn check_item(config: &VaultConfig, item: &DelayItem) -> Result<(), SignError> {
    if item.operation == Operation::DelegateCall {
        return Err(refused(ReasonCode::SafeDelegatecall));
    }
    if item.to == config.safe || item.to == config.delay {
        return Err(refused(ReasonCode::SafeAdminCall));
    }
    Ok(())
}

fn item_call(config: &VaultConfig, signature: &str, item: &DelayItem) -> ChainCall {
    ChainCall {
        to: config.delay,
        data: abi::call(
            signature,
            &[
                Token::Address(item.to),
                Token::Uint(item.value),
                Token::Bytes(item.data.clone()),
                Token::uint(item.operation.code()),
            ],
        ),
        value: U256::ZERO,
    }
}

/// Queues a withdrawal through `execTransactionFromModule`; the owner phone signs it as an
/// ordinary transaction.
///
/// # Errors
///
/// `Refused` for a delegate call or a call to the Safe or the Delay.
pub fn delay_queue_call(config: &VaultConfig, item: &DelayItem) -> Result<ChainCall, SignError> {
    check_item(config, item)?;
    Ok(item_call(
        config,
        "execTransactionFromModule(address,uint256,bytes,uint8)",
        item,
    ))
}

/// Executes the head item once its cooldown has passed. Anyone may send it.
///
/// # Errors
///
/// As [`delay_queue_call`].
pub fn delay_execute_call(config: &VaultConfig, item: &DelayItem) -> Result<ChainCall, SignError> {
    check_item(config, item)?;
    Ok(item_call(
        config,
        "executeNextTx(address,uint256,bytes,uint8)",
        item,
    ))
}

/// Moves the Delay past items whose expiry has passed.
#[must_use]
pub fn delay_skip_expired_call(config: &VaultConfig) -> ChainCall {
    ChainCall {
        to: config.delay,
        data: abi::call("skipExpired()", &[]),
        value: U256::ZERO,
    }
}

/// The guardian's `cancel(newTxNonce)` on the canceller. The Delay refuses a value that is
/// not above `tx_nonce` or is above `queue_nonce`; asking for one here fails before a fee is
/// spent.
///
/// # Errors
///
/// `Refused` with `malformed_input` when `new_tx_nonce` is outside `(tx_nonce, queue_nonce]`.
pub fn guardian_cancel_call(
    config: &VaultConfig,
    state: &DelayState,
    new_tx_nonce: U256,
) -> Result<ChainCall, SignError> {
    if new_tx_nonce <= state.tx_nonce || new_tx_nonce > state.queue_nonce {
        return Err(refused(ReasonCode::MalformedInput));
    }
    Ok(ChainCall {
        to: config.canceller,
        data: abi::call("cancel(uint256)", &[Token::Uint(new_tx_nonce)]),
        value: U256::ZERO,
    })
}

/// Releases the head item before its cooldown ends, with both phones' signatures: one batch
/// that makes the item's call from the Safe and moves the Delay past it.
///
/// # Errors
///
/// `Refused` when the queue is empty, or for an item [`delay_queue_call`] would refuse.
pub fn delay_release_request(
    config: &VaultConfig,
    state: &DelayState,
    safe_nonce: U256,
    item: &DelayItem,
) -> Result<SafeTx, SignError> {
    check_item(config, item)?;
    if state.tx_nonce >= state.queue_nonce {
        return Err(refused(ReasonCode::MalformedInput));
    }
    let next = state
        .tx_nonce
        .checked_add(U256::ONE)
        .ok_or_else(|| refused(ReasonCode::MalformedInput))?;
    let calls = [
        MultiSendCall {
            to: item.to,
            value: item.value,
            data: item.data.clone(),
        },
        MultiSendCall {
            to: config.delay,
            value: U256::ZERO,
            data: abi::call("setTxNonce(uint256)", &[Token::Uint(next)]),
        },
    ];
    Ok(batch_tx(config.chain_id, config.safe, safe_nonce, &calls))
}

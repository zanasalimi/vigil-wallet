//! Safe 1.4.1 transactions: the EIP-712 hash both owners sign, the `execTransaction` call that
//! carries their signatures, and the `MultiSendCallOnly` packing.

use alloy_primitives::{Address, B256, U256, keccak256};
use k256::ecdsa::{RecoveryId, Signature, VerifyingKey};

use super::abi::{self, Token};
use super::pins::MULTISEND_CALL_ONLY;
use super::{ChainCall, refused};
use crate::policy::{ReasonCode, SignError};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Operation {
    Call,
    DelegateCall,
}

impl Operation {
    pub(crate) const fn code(self) -> u8 {
        match self {
            Self::Call => 0,
            Self::DelegateCall => 1,
        }
    }
}

/// A Safe transaction. Gas, base gas, gas price, gas token and refund receiver are not fields:
/// a refund would let whoever relays the transaction be paid out of the vault, so they are
/// always zero.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SafeTx {
    pub chain_id: u64,
    pub safe: Address,
    pub to: Address,
    pub value: U256,
    pub data: Vec<u8>,
    pub operation: Operation,
    pub nonce: U256,
}

/// The hash `Safe.getTransactionHash` returns: the EIP-712 digest with the domain
/// `{chainId, verifyingContract}`.
#[must_use]
pub fn safe_tx_hash(tx: &SafeTx) -> B256 {
    let domain_typehash = keccak256("EIP712Domain(uint256 chainId,address verifyingContract)");
    let tx_typehash = keccak256(
        "SafeTx(address to,uint256 value,bytes data,uint8 operation,uint256 safeTxGas,uint256 baseGas,uint256 gasPrice,address gasToken,address refundReceiver,uint256 nonce)",
    );
    let domain = keccak256(abi::encode(&[
        Token::Uint(domain_typehash.into()),
        Token::uint(tx.chain_id),
        Token::Address(tx.safe),
    ]));
    let zero = || Token::Uint(U256::ZERO);
    let structure = keccak256(abi::encode(&[
        Token::Uint(tx_typehash.into()),
        Token::Address(tx.to),
        Token::Uint(tx.value),
        Token::Uint(keccak256(&tx.data).into()),
        Token::uint(tx.operation.code()),
        zero(),
        zero(),
        zero(),
        Token::Address(Address::ZERO),
        Token::Address(Address::ZERO),
        Token::Uint(tx.nonce),
    ]));
    let mut preimage = vec![0x19, 0x01];
    preimage.extend_from_slice(domain.as_slice());
    preimage.extend_from_slice(structure.as_slice());
    keccak256(preimage)
}

/// An owner's signature over a [`safe_tx_hash`], `r || s || v` with `v` 27 or 28.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SafeSignature {
    pub signer: Address,
    pub signature: [u8; 65],
}

/// The address that signed `hash`, for a signature whose `v` is 27 or 28.
pub(crate) fn recover(hash: &B256, signature: &[u8; 65]) -> Option<Address> {
    let (rs, v) = signature.split_at(64);
    let recovery = RecoveryId::from_byte(v.first()?.checked_sub(27)?)?;
    let parsed = Signature::from_slice(rs).ok()?;
    let key = VerifyingKey::recover_from_prehash(hash.as_slice(), &parsed, recovery).ok()?;
    let point = key.to_sec1_point(false);
    let coordinates = point.as_bytes().get(1..)?;
    Some(Address::from_word(keccak256(coordinates)))
}

/// `execTransaction` with the signatures sorted by signer address, which the Safe requires.
/// Each signature must recover to its signer, the signers must be distinct owners and their
/// number must equal `threshold`.
///
/// # Errors
///
/// `Refused` with `malformed_input` for any signature set the Safe would not accept.
pub fn safe_exec_call(
    tx: &SafeTx,
    owners: &[Address],
    threshold: u8,
    signatures: &[SafeSignature],
) -> Result<ChainCall, SignError> {
    let bad = || refused(ReasonCode::MalformedInput);
    if threshold == 0 || signatures.len() != usize::from(threshold) {
        return Err(bad());
    }
    let hash = safe_tx_hash(tx);
    let mut sorted = signatures.to_vec();
    sorted.sort_by_key(|s| s.signer);
    for pair in sorted.windows(2) {
        if pair.first().map(|s| s.signer) == pair.get(1).map(|s| s.signer) {
            return Err(bad());
        }
    }
    for signature in &sorted {
        if !owners.contains(&signature.signer)
            || recover(&hash, &signature.signature) != Some(signature.signer)
        {
            return Err(bad());
        }
    }
    let packed: Vec<u8> = sorted.iter().flat_map(|s| s.signature).collect();
    let zero = || Token::Uint(U256::ZERO);
    let data = abi::call(
        "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)",
        &[
            Token::Address(tx.to),
            Token::Uint(tx.value),
            Token::Bytes(tx.data.clone()),
            Token::uint(tx.operation.code()),
            zero(),
            zero(),
            zero(),
            Token::Address(Address::ZERO),
            Token::Address(Address::ZERO),
            Token::Bytes(packed),
        ],
    );
    Ok(ChainCall {
        to: tx.safe,
        data,
        value: U256::ZERO,
    })
}

/// One call of a `MultiSendCallOnly` batch. Batches only ever make plain calls.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MultiSendCall {
    pub to: Address,
    pub value: U256,
    pub data: Vec<u8>,
}

/// `multiSend(bytes)` with each call packed as `operation, to, value, length, data`.
#[must_use]
pub fn multi_send_calldata(calls: &[MultiSendCall]) -> Vec<u8> {
    let mut packed = Vec::new();
    for call in calls {
        packed.push(Operation::Call.code());
        packed.extend_from_slice(call.to.as_slice());
        packed.extend_from_slice(&call.value.to_be_bytes::<32>());
        packed.extend_from_slice(&U256::from(call.data.len()).to_be_bytes::<32>());
        packed.extend_from_slice(&call.data);
    }
    abi::call("multiSend(bytes)", &[Token::Bytes(packed)])
}

/// A Safe transaction that delegates to the pinned `MultiSendCallOnly` with `calls`.
#[must_use]
pub fn batch_tx(chain_id: u64, safe: Address, nonce: U256, calls: &[MultiSendCall]) -> SafeTx {
    SafeTx {
        chain_id,
        safe,
        to: MULTISEND_CALL_ONLY,
        value: U256::ZERO,
        data: multi_send_calldata(calls),
        operation: Operation::DelegateCall,
        nonce,
    }
}

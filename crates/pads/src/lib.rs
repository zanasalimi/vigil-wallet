//! Creates the pad vaults on the test network and hands each one to the burn address.
//!
//! This is a separate binary because it signs, and the signing code must not be linked into
//! the API server. The deployer key is read from a file outside every repository, only here,
//! and never printed or logged.

#![forbid(unsafe_code)]

mod node;

use std::future::Future;
use std::path::Path;

use alloy_primitives::{Address, U256, hex};
use vigil_api::chain::Chain;
use vigil_api::verify_vault;
use vigil_core::signing::{address_of, sign_digest};
use vigil_core::vault::{
    BASE_SEPOLIA, PAD_DEPLOYER, PAD_OWNER, PadVault, SafeSignature, pad_vaults, safe_exec_call,
    safe_tx_hash,
};
use zeroize::Zeroizing;

pub use node::RpcNode;

/// Selector of `getOwners()`.
const GET_OWNERS: [u8; 4] = [0xa0, 0xe6, 0x7e, 0x2b];

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum PadsError {
    #[error("the deployer key file does not exist or cannot be read")]
    KeyMissing,
    #[error("the deployer key file does not hold one 32-byte hex key")]
    KeyMalformed,
    #[error("the key in the file is not the deployer the core pins")]
    KeyMismatch,
    #[error("pads are only deployed on Base Sepolia (chain id 84532)")]
    WrongChain,
    #[error("the node did not answer in time or refused the request")]
    Node,
    #[error("a transaction was mined but reverted")]
    Reverted,
    #[error("the handover could not be signed")]
    Signing,
    #[error("pad {0} is not in its final state on chain")]
    NotFinal(Address),
}

/// The key in `text`, which must belong to `expected`. The text is `0x` and 64 hex digits, with
/// optional surrounding whitespace.
///
/// # Errors
///
/// `KeyMalformed` for anything else, `KeyMismatch` for another account's key.
pub fn parse_key(text: &str, expected: Address) -> Result<Zeroizing<[u8; 32]>, PadsError> {
    let trimmed = text.trim();
    let digits = trimmed.strip_prefix("0x").unwrap_or(trimmed);
    let bytes = Zeroizing::new(hex::decode(digits).map_err(|_| PadsError::KeyMalformed)?);
    let key: [u8; 32] = bytes
        .as_slice()
        .try_into()
        .map_err(|_| PadsError::KeyMalformed)?;
    let key = Zeroizing::new(key);
    let owner = address_of(&key).map_err(|_| PadsError::KeyMalformed)?;
    if owner == expected {
        Ok(key)
    } else {
        Err(PadsError::KeyMismatch)
    }
}

/// The pinned deployer's key from the file at `path`.
///
/// # Errors
///
/// `KeyMissing` when the file cannot be read, otherwise as [`parse_key`].
pub fn read_key(path: &Path) -> Result<Zeroizing<[u8; 32]>, PadsError> {
    let text = Zeroizing::new(std::fs::read_to_string(path).map_err(|_| PadsError::KeyMissing)?);
    parse_key(&text, PAD_DEPLOYER)
}

/// What the deployer needs from a node besides reads.
pub trait PadNode {
    fn chain_id(&self) -> impl Future<Output = Result<u64, PadsError>> + Send;

    /// Sends a transaction from the deployer and returns once it is mined and succeeded.
    fn send(
        &self,
        to: Address,
        data: Vec<u8>,
    ) -> impl Future<Output = Result<(), PadsError>> + Send;
}

/// `getOwners()` output for exactly one owner.
fn one_owner(owner: Address) -> Vec<u8> {
    let mut out = U256::from(32).to_be_bytes::<32>().to_vec();
    out.extend_from_slice(&U256::from(1).to_be_bytes::<32>());
    out.extend_from_slice(owner.into_word().as_slice());
    out
}

fn node_error<T, E>(result: Result<T, E>) -> Result<T, PadsError> {
    result.map_err(|_| PadsError::Node)
}

/// Brings every pad to its final state and checks it on chain. Safe to run again: a pad that
/// is further along only gets the steps it still needs.
///
/// # Errors
///
/// `WrongChain` before anything is sent unless the node is on Base Sepolia; `NotFinal` when,
/// after the sends, a pad does not read as handed over.
pub async fn deploy<N: PadNode>(
    node: &N,
    chain: &dyn Chain,
    key: &[u8; 32],
) -> Result<(), PadsError> {
    let chain_id = node.chain_id().await?;
    if chain_id != BASE_SEPOLIA {
        return Err(PadsError::WrongChain);
    }
    let owner = address_of(key).map_err(|_| PadsError::KeyMalformed)?;
    let pads = pad_vaults(chain_id);
    for pad in &pads {
        advance(node, chain, key, owner, pad).await?;
    }
    let head = node_error(chain.head(chain_id).await)?;
    for pad in &pads {
        verify_vault(chain, chain_id, pad.safe, pad.delay, head)
            .await
            .map_err(|_| PadsError::NotFinal(pad.safe))?;
    }
    Ok(())
}

async fn advance<N: PadNode>(
    node: &N,
    chain: &dyn Chain,
    key: &[u8; 32],
    owner: Address,
    pad: &PadVault,
) -> Result<(), PadsError> {
    let chain_id = pad.chain_id;
    for (step, created) in pad.steps.iter().zip([pad.safe, pad.delay]) {
        let head = node_error(chain.head(chain_id).await)?;
        if node_error(chain.code(chain_id, created, head).await)?.is_empty() {
            node.send(step.to, step.data.clone()).await?;
        }
    }
    let head = node_error(chain.head(chain_id).await)?;
    let owners = node_error(
        chain
            .call(chain_id, pad.safe, GET_OWNERS.to_vec().into(), head)
            .await,
    )?;
    if owners.as_ref() == one_owner(PAD_OWNER).as_slice() {
        return Ok(());
    }
    if owners.as_ref() != one_owner(owner).as_slice() {
        return Err(PadsError::NotFinal(pad.safe));
    }
    let signature =
        sign_digest(key, &safe_tx_hash(&pad.handover).0).map_err(|_| PadsError::Signing)?;
    let exec = safe_exec_call(
        &pad.handover,
        &[owner],
        1,
        &[SafeSignature {
            signer: owner,
            signature,
        }],
    )
    .map_err(|_| PadsError::Signing)?;
    node.send(exec.to, exec.data).await
}

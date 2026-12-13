//! The deployer's JSON-RPC connection: builds, signs and sends legacy transactions and waits
//! for them. Every call has a timeout and a bounded number of tries; a send is tried once,
//! because a lost answer is resolved by running the command again.

use std::time::Duration;

use alloy_primitives::{Address, B256, Bytes, U64, U256};
use alloy_rlp::{Encodable, encode_list};
use alloy_rpc_client::{ClientBuilder, RpcClient};
use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use url::Url;
use vigil_core::signing::sign_transaction;
use vigil_core::vault::PAD_DEPLOYER;
use vigil_watcher::provider::{RetryPolicy, classify, with_retry};
use zeroize::Zeroizing;

use crate::{PadNode, PadsError};

const READS: RetryPolicy = RetryPolicy {
    attempts: 3,
    base_delay: Duration::from_millis(250),
    call_timeout: Duration::from_secs(15),
};
const SEND: RetryPolicy = RetryPolicy {
    attempts: 1,
    base_delay: Duration::ZERO,
    call_timeout: Duration::from_secs(15),
};
/// Two seconds apart, so a transaction has two minutes to be mined.
const RECEIPT_POLLS: u32 = 60;
const POLL_EVERY: Duration = Duration::from_secs(2);

#[derive(Debug, serde::Deserialize)]
struct Receipt {
    status: Option<U64>,
    #[serde(rename = "blockNumber")]
    block_number: U64,
}

/// What a JSON-RPC answer must be to cross the client.
trait Reply: DeserializeOwned + std::fmt::Debug + Send + Sync + Unpin + 'static {}
impl<T: DeserializeOwned + std::fmt::Debug + Send + Sync + Unpin + 'static> Reply for T {}

pub struct RpcNode {
    client: RpcClient,
    key: Zeroizing<[u8; 32]>,
}

impl RpcNode {
    #[must_use]
    pub fn new(url: Url, key: Zeroizing<[u8; 32]>) -> Self {
        Self {
            client: ClientBuilder::default().http(url),
            key,
        }
    }

    async fn rpc<T: Reply>(
        &self,
        policy: RetryPolicy,
        method: &'static str,
        params: Value,
    ) -> Result<T, PadsError> {
        with_retry(policy, || async {
            self.client
                .request(method, params.clone())
                .await
                .map_err(|e| classify(&e))
        })
        .await
        .map_err(|_| PadsError::Node)
    }

    async fn read<T: Reply>(&self, method: &'static str, params: Value) -> Result<T, PadsError> {
        self.rpc(READS, method, params).await
    }

    async fn mined(&self, hash: B256) -> Result<(), PadsError> {
        for _ in 0..RECEIPT_POLLS {
            let receipt: Option<Receipt> = self
                .read("eth_getTransactionReceipt", json!([hash]))
                .await?;
            if let Some(receipt) = receipt {
                if receipt.status != Some(U64::from(1)) {
                    return Err(PadsError::Reverted);
                }
                // Reads go through other connections that may sit on a node still behind.
                let head: U64 = self.read("eth_blockNumber", json!([])).await?;
                if head >= receipt.block_number {
                    return Ok(());
                }
            }
            tokio::time::sleep(POLL_EVERY).await;
        }
        Err(PadsError::Node)
    }
}

/// An unsigned EIP-155 legacy transaction with no value.
fn unsigned_legacy(
    chain_id: u64,
    nonce: u64,
    gas_price: U256,
    gas_limit: u64,
    to: Address,
    data: Vec<u8>,
) -> Vec<u8> {
    let data = Bytes::from(data);
    let items: [&dyn Encodable; 9] = [
        &nonce,
        &gas_price,
        &gas_limit,
        &to,
        &U256::ZERO,
        &data,
        &chain_id,
        &0_u8,
        &0_u8,
    ];
    let mut out = Vec::new();
    encode_list::<&dyn Encodable, dyn Encodable>(&items, &mut out);
    out
}

impl PadNode for RpcNode {
    async fn chain_id(&self) -> Result<u64, PadsError> {
        let id: U64 = self.read("eth_chainId", json!([])).await?;
        Ok(id.to())
    }

    async fn send(&self, to: Address, data: Vec<u8>) -> Result<(), PadsError> {
        let chain_id = self.chain_id().await?;
        let nonce: U64 = self
            .read("eth_getTransactionCount", json!([PAD_DEPLOYER, "pending"]))
            .await?;
        let price: U256 = self.read("eth_gasPrice", json!([])).await?;
        let estimate: U64 = self
            .read(
                "eth_estimateGas",
                json!([{"from": PAD_DEPLOYER, "to": to, "data": Bytes::from(data.clone())}]),
            )
            .await?;
        // The estimate is what the call needs now; the margin covers state that moves before it
        // is mined.
        let gas_limit = estimate
            .to::<u64>()
            .checked_mul(3)
            .map(|gas| gas / 2)
            .ok_or(PadsError::Node)?;
        let gas_price = price.checked_mul(U256::from(2)).ok_or(PadsError::Node)?;
        let unsigned = unsigned_legacy(chain_id, nonce.to(), gas_price, gas_limit, to, data);
        let raw =
            sign_transaction(&self.key, chain_id, &unsigned).map_err(|_| PadsError::Signing)?;
        let hash: B256 = self
            .rpc(SEND, "eth_sendRawTransaction", json!([Bytes::from(raw)]))
            .await?;
        self.mined(hash).await
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "tests assert by panicking")]

    use super::*;

    #[test]
    fn the_unsigned_transaction_is_one_the_signer_accepts_for_its_own_chain_only() {
        let key = [7_u8; 32];
        let unsigned = unsigned_legacy(
            84_532,
            3,
            U256::from(1_000_000_u64),
            90_000,
            Address::repeat_byte(0xaa),
            vec![1, 2, 3],
        );

        let signed = sign_transaction(&key, 84_532, &unsigned).unwrap();

        assert!(signed.len() > unsigned.len());
        assert!(sign_transaction(&key, 1, &unsigned).is_err());
    }
}

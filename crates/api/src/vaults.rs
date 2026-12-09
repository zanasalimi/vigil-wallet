//! `POST /v1/vaults/watch`: adds a Safe and its Delay module to the public watch set.

use alloy_primitives::{Address, B256, U256, address, keccak256};
use alloy_sol_types::{SolCall, sol};
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use serde::Deserialize;

use crate::AppState;
use vigil_core::vault::{
    PAD_OWNER, SAFE_PROXY_RUNTIME_HASH, SAFE_SINGLETON, canceller_guardian, chain_pins,
    is_delay_code, pad_vaults,
};

use crate::chain::{Chain, ChainError};
use crate::error::{ApiError, Reason};
use crate::request::{self, invalid, json_body, required, supported_chain};
use crate::store::StoreError;

/// The Safe's list of modules starts after this address.
const SENTINEL: Address = address!("0000000000000000000000000000000000000001");
/// A vault has two modules, so a page this size also shows a third.
const MODULE_PAGE: u64 = 10;

sol! {
    function avatar() external view returns (address);
    function target() external view returns (address);
    function getModulesPaginated(address start, uint256 pageSize)
        external view returns (address[] array, address next);
    function getOwners() external view returns (address[]);
    function getThreshold() external view returns (uint256);
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    chain_id: Option<String>,
    safe: Option<String>,
    delay_module: Option<String>,
}

pub(crate) async fn watch(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, ApiError> {
    let request: Request = json_body(&headers, &body)?;
    let chain_id = vault_chain(required(request.chain_id.as_deref(), "chain_id")?)?;
    let safe = request::address(required(request.safe.as_deref(), "safe")?, "safe")?;
    let module = request::address(
        required(request.delay_module.as_deref(), "delay_module")?,
        "delay_module",
    )?;

    // A vault already in the set is answered the same way without asking the node: the answer
    // and its timing then do not depend on whether a check ran, and the many installs that
    // register the same shared pad vaults cost one node read, not one each. The sweep is what
    // keeps entries honest after this.
    let known = state
        .store()
        .is_watched(chain_id, safe, module)
        .await
        .map_err(|_| ApiError::Unavailable)?;
    if !known {
        let chain = state.services.chain.as_ref();
        let head = chain.head(chain_id).await.map_err(unavailable)?;
        verify_vault(chain, chain_id, safe, module, head).await?;
    }

    state
        .store()
        .watch_vault(chain_id, safe, module, state.now())
        .await
        .map_err(|e| {
            if e == StoreError::WatchSetFull {
                // The chain id is public and the only thing logged; an operator has to see this.
                tracing::warn!(
                    event = "watch_set_full",
                    chain_id,
                    "vault watch set is full"
                );
            }
            ApiError::Unavailable
        })?;
    Ok(StatusCode::NO_CONTENT)
}

/// A chain a vault can live on: one the core has pins for. The app verifies vaults against
/// those pins, so the server accepts nothing the app would not.
pub(crate) fn vault_chain(text: &str) -> Result<u64, ApiError> {
    let chain_id = supported_chain(text, "chain_id")?;
    if chain_pins(chain_id).is_some() {
        Ok(chain_id)
    } else {
        Err(invalid("chain_id", Reason::InvalidValue))
    }
}

/// Checks what a server can of what the app checks before it calls a vault protected: the
/// Safe is the pinned proxy over the pinned singleton, the Delay is the pinned clone, the Safe's
/// two modules are that Delay and a canceller built from the template for this Safe and Delay,
/// and that canceller's guardian is one of the Safe's two owners. The owner and cooldown are
/// the app's secret to keep, so they are not checked here.
///
/// Without this, anyone could fill the watch set with two small contracts that merely answer
/// the right questions, and the vaults behind them would get no alerts.
pub async fn verify_vault(
    chain: &dyn Chain,
    chain_id: u64,
    safe: Address,
    delay: Address,
    block: u64,
) -> Result<(), ApiError> {
    // A pad has no canceller and a burn address as its only owner, so it gets its own check.
    if pad_vaults(chain_id)
        .iter()
        .any(|pad| pad.safe == safe && pad.delay == delay)
    {
        return verify_pad(chain, chain_id, safe, delay, block).await;
    }
    let modules_call = getModulesPaginatedCall {
        start: SENTINEL,
        pageSize: U256::from(MODULE_PAGE),
    }
    .abi_encode();
    let owners_call = getOwnersCall {}.abi_encode();
    let threshold_call = getThresholdCall {}.abi_encode();
    let (safe_code, delay_code, singleton, modules, owners, threshold, guarded) = tokio::try_join!(
        async { soft(chain.code(chain_id, safe, block).await) },
        async { soft(chain.code(chain_id, delay, block).await) },
        async { soft(chain.storage(chain_id, safe, B256::ZERO, block).await) },
        async { soft(chain.call(chain_id, safe, modules_call.into(), block).await) },
        async { soft(chain.call(chain_id, safe, owners_call.into(), block).await) },
        async {
            soft(
                chain
                    .call(chain_id, safe, threshold_call.into(), block)
                    .await,
            )
        },
        guards_only(chain, chain_id, delay, safe, block),
    )?;

    let is_safe = safe_code.is_some_and(|code| keccak256(&code) == SAFE_PROXY_RUNTIME_HASH)
        && singleton.and_then(|word| address_word(word.as_slice())) == Some(SAFE_SINGLETON);
    if !is_safe {
        return Err(invalid("safe", Reason::InvalidValue));
    }
    if !delay_code.is_some_and(|code| is_delay_code(&code)) || !guarded {
        return Err(invalid("delay_module", Reason::InvalidValue));
    }

    let modules = modules
        .and_then(|data| getModulesPaginatedCall::abi_decode_returns(&data).ok())
        .filter(|page| page.next == SENTINEL)
        .map(|page| page.array);
    let canceller = match modules.as_deref() {
        Some([a, b]) if *a == delay && *b != delay => *b,
        Some([a, b]) if *b == delay && *a != delay => *a,
        _ => return Err(invalid("delay_module", Reason::InvalidValue)),
    };
    let canceller_code = soft(chain.code(chain_id, canceller, block).await)?;
    let guardian = canceller_code.and_then(|code| canceller_guardian(&code, safe, delay));
    let owners = owners.and_then(|data| getOwnersCall::abi_decode_returns(&data).ok());
    // Both phones must agree to a change, so a Safe that one owner can move alone is not a vault.
    let both_needed = threshold
        .and_then(|data| getThresholdCall::abi_decode_returns(&data).ok())
        .is_some_and(|threshold| threshold == U256::from(2));
    let bound = match (guardian, owners) {
        (Some(guardian), Some(owners)) => {
            both_needed && owners.len() == 2 && owners.contains(&guardian)
        }
        _ => false,
    };
    if bound {
        Ok(())
    } else {
        Err(invalid("delay_module", Reason::InvalidValue))
    }
}

/// A pad is a vault apart from the canceller and the owners: the Delay is its only module and
/// the burn address its only owner, so a pad that was not handed over, or that someone else
/// holds, is refused like any other contract that only claims to be a vault.
async fn verify_pad(
    chain: &dyn Chain,
    chain_id: u64,
    safe: Address,
    delay: Address,
    block: u64,
) -> Result<(), ApiError> {
    let (safe_code, delay_code, singleton, modules, owners, threshold, guarded) = tokio::try_join!(
        async { soft(chain.code(chain_id, safe, block).await) },
        async { soft(chain.code(chain_id, delay, block).await) },
        async { soft(chain.storage(chain_id, safe, B256::ZERO, block).await) },
        async {
            let call = getModulesPaginatedCall {
                start: SENTINEL,
                pageSize: U256::from(MODULE_PAGE),
            };
            soft(
                chain
                    .call(chain_id, safe, call.abi_encode().into(), block)
                    .await,
            )
        },
        async {
            soft(
                chain
                    .call(chain_id, safe, getOwnersCall {}.abi_encode().into(), block)
                    .await,
            )
        },
        async {
            soft(
                chain
                    .call(
                        chain_id,
                        safe,
                        getThresholdCall {}.abi_encode().into(),
                        block,
                    )
                    .await,
            )
        },
        guards_only(chain, chain_id, delay, safe, block),
    )?;
    let is_safe = safe_code.is_some_and(|code| keccak256(&code) == SAFE_PROXY_RUNTIME_HASH)
        && singleton.and_then(|word| address_word(word.as_slice())) == Some(SAFE_SINGLETON);
    let is_delay = delay_code.is_some_and(|code| is_delay_code(&code)) && guarded;
    let only_delay = modules
        .and_then(|data| getModulesPaginatedCall::abi_decode_returns(&data).ok())
        .is_some_and(|page| page.next == SENTINEL && page.array == [delay]);
    let burned = owners
        .and_then(|data| getOwnersCall::abi_decode_returns(&data).ok())
        .is_some_and(|owners| owners == [PAD_OWNER]);
    let alone = threshold
        .and_then(|data| getThresholdCall::abi_decode_returns(&data).ok())
        .is_some_and(|threshold| threshold == U256::from(1));
    if is_safe && is_delay && only_delay && burned && alone {
        Ok(())
    } else {
        Err(invalid("delay_module", Reason::InvalidValue))
    }
}

/// A chain read where a node's refusal or an unparseable answer means the contract is not what
/// was asked for, and anything else means the node is unavailable.
fn soft<T>(result: Result<T, ChainError>) -> Result<Option<T>, ApiError> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(ChainError::Rejected | ChainError::Malformed) => Ok(None),
        Err(other) => Err(unavailable(other)),
    }
}

/// True when the module's `avatar` and `target` are both `safe`: it acts on this Safe and
/// nothing else. A contract that does not answer is not a Delay.
async fn guards_only(
    chain: &dyn Chain,
    chain_id: u64,
    module: Address,
    safe: Address,
    block: u64,
) -> Result<bool, ApiError> {
    let read = |data: Vec<u8>| async move {
        let word = soft(chain.call(chain_id, module, data.into(), block).await)?;
        Ok::<_, ApiError>(word.and_then(|word| address_word(&word)))
    };
    let (avatar, target) = tokio::try_join!(
        read(avatarCall {}.abi_encode()),
        read(targetCall {}.abi_encode())
    )?;
    Ok(avatar == Some(safe) && target == Some(safe))
}

/// The address a call returned, or `None` for anything but one clean 32-byte word.
fn address_word(word: &[u8]) -> Option<Address> {
    let (padding, address) = word.split_at_checked(12)?;
    (word.len() == 32 && padding.iter().all(|b| *b == 0)).then(|| Address::from_slice(address))
}

fn unavailable(_: ChainError) -> ApiError {
    ApiError::Unavailable
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_address_word_needs_clean_padding_and_the_full_length() {
        let mut word = [0_u8; 32];
        word[12..].copy_from_slice(&[0xaa; 20]);
        assert_eq!(address_word(&word), Some(Address::repeat_byte(0xaa)));
        word[0] = 1;
        assert_eq!(address_word(&word), None);
        assert_eq!(address_word(&word[12..]), None);
        assert_eq!(address_word(&[]), None);
    }
}

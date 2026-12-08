//! `POST /v1/vaults/watch`: adds a Safe and its Delay module to the public watch set.

use alloy_primitives::{Address, Bytes as EvmBytes};
use alloy_sol_types::{SolCall, sol};
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use serde::Deserialize;

use crate::AppState;
use crate::chain::{Chain, ChainError};
use crate::error::{ApiError, Reason};
use crate::request::{address, invalid, json_body, required, supported_chain};

/// `isModuleEnabled(address)`.
const IS_MODULE_ENABLED: [u8; 4] = [0x2d, 0x9a, 0xd5, 0x3d];
/// Seconds a client waits before asking again when the watch set is full. Entries expire daily
/// at the earliest, so an hour is a polite floor.
const FULL_RETRY_AFTER_SECS: u64 = 3_600;

sol! {
    function avatar() external view returns (address);
    function target() external view returns (address);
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
    let chain_id = supported_chain(
        required(request.chain_id.as_deref(), "chain_id")?,
        "chain_id",
    )?;
    let safe = address(required(request.safe.as_deref(), "safe")?, "safe")?;
    let module = address(
        required(request.delay_module.as_deref(), "delay_module")?,
        "delay_module",
    )?;

    // Only a module the Safe really has enabled is worth watching; the check also keeps the
    // set from filling with arbitrary addresses.
    let chain = state.services.chain.as_ref();
    let head = chain.head(chain_id).await.map_err(unavailable)?;
    let answer = chain
        .call(chain_id, safe, enabled_call(module), head)
        .await
        .map_err(|error| match error {
            // A Safe that does not answer the call is not one.
            ChainError::Rejected => invalid("safe", Reason::InvalidValue),
            other => unavailable(other),
        })?;
    if !is_true(&answer) {
        return Err(invalid("delay_module", Reason::InvalidValue));
    }
    if !guards_only(chain, chain_id, module, safe, head).await? {
        return Err(invalid("delay_module", Reason::InvalidValue));
    }

    let accepted = state
        .store()
        .watch_vault(chain_id, safe, module, state.now())
        .await
        .map_err(|_| ApiError::Unavailable)?;
    if !accepted {
        return Err(ApiError::RateLimited {
            retry_after_secs: FULL_RETRY_AFTER_SECS,
        });
    }
    Ok(StatusCode::NO_CONTENT)
}

/// True when the module's `avatar` and `target` are both `safe`: it acts on this Safe and
/// nothing else. A contract that does not answer is not a Delay.
pub(crate) async fn guards_only(
    chain: &dyn Chain,
    chain_id: u64,
    module: Address,
    safe: Address,
    block: u64,
) -> Result<bool, ApiError> {
    let read = |data: Vec<u8>| async move {
        match chain.call(chain_id, module, data.into(), block).await {
            Ok(word) => Ok(address_word(&word)),
            Err(ChainError::Rejected | ChainError::Malformed) => Ok(None),
            Err(other) => Err(unavailable(other)),
        }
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

fn enabled_call(module: Address) -> EvmBytes {
    let mut data = IS_MODULE_ENABLED.to_vec();
    data.extend_from_slice(&[0; 12]);
    data.extend_from_slice(module.as_slice());
    data.into()
}

fn is_true(word: &[u8]) -> bool {
    word.len() == 32 && word.iter().take(31).all(|b| *b == 0) && word.last() == Some(&1)
}

#[cfg(test)]
mod tests {
    use alloy_primitives::address;

    use super::*;

    #[test]
    fn the_call_is_the_selector_and_a_padded_address() {
        let data = enabled_call(address!("00000000000000000000000000000000000000aa"));
        assert_eq!(data.len(), 36);
        assert_eq!(data[..4], [0x2d, 0x9a, 0xd5, 0x3d]);
        assert_eq!(data[35], 0xaa);
    }

    #[test]
    fn only_the_word_one_counts_as_enabled() {
        let mut one = [0_u8; 32];
        one[31] = 1;
        assert!(is_true(&one));
        assert!(!is_true(&[0_u8; 32]));
        one[0] = 1;
        assert!(!is_true(&one));
        assert!(!is_true(&[]));
        assert!(!is_true(&[1]));
    }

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

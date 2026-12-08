//! `POST /v1/vaults/watch`: adds a Safe and its Delay module to the public watch set.

use alloy_primitives::{Address, Bytes as EvmBytes};
use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use serde::Deserialize;

use crate::AppState;
use crate::chain::ChainError;
use crate::error::{ApiError, Reason};
use crate::request::{address, invalid, json_body, required, supported_chain};

/// `isModuleEnabled(address)`.
const IS_MODULE_ENABLED: [u8; 4] = [0x2d, 0x9a, 0xd5, 0x3d];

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
    let chain = &state.services.chain;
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

    state
        .store()
        .watch_vault(chain_id, safe, module, state.now())
        .await
        .map_err(|_| ApiError::Unavailable)?;
    Ok(StatusCode::NO_CONTENT)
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
}

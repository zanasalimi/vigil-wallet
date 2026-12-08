//! Building the signed envelope every `*signed*` endpoint returns.

use axum::body::Body;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::Response;
use serde::Serialize;
use vigil_core::signed_response::ResponseHeader;

use crate::error::ApiError;
use crate::{AppState, RequestHash};

/// The contract never lets a signed response live longer than this.
pub(crate) const MAX_LIFETIME_SECS: u64 = 300;

/// What a signed answer is bound to besides the request.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Binding {
    pub chain_id: u64,
    pub block_number: u64,
    pub lifetime_secs: u64,
}

impl Binding {
    pub(crate) const fn chain_independent(lifetime_secs: u64) -> Self {
        Self {
            chain_id: 0,
            block_number: 0,
            lifetime_secs,
        }
    }
}

/// Serialises `body`, signs it for the request it answers and wraps it in the envelope.
pub(crate) fn signed<T: Serialize>(
    state: &AppState,
    request: RequestHash,
    binding: Binding,
    body: &T,
) -> Result<Response, ApiError> {
    let bytes = serde_json::to_vec(body).map_err(|_| ApiError::Internal)?;
    let issued_at = state.now();
    let header = ResponseHeader {
        chain_id: binding.chain_id,
        block_number: binding.block_number,
        issued_at,
        expires_at: issued_at.saturating_add(binding.lifetime_secs.min(MAX_LIFETIME_SECS)),
    };
    let envelope = state.services.signer.envelope(&request.0, &header, &bytes);
    let mut response = Response::new(Body::from(envelope));
    *response.status_mut() = StatusCode::OK;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    Ok(response)
}

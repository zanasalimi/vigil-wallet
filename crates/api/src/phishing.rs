//! `GET /v1/phishing-domains`: the block and allow lists for WalletConnect checks.

use axum::Extension;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::Uri;
use axum::response::Response;
use serde::Serialize;

use crate::error::ApiError;
use crate::request::{no_body, since_cursor};
use crate::respond::{self, Binding};
use crate::time::rfc3339;
use crate::{AppState, RequestHash};

/// The contract's page size, counted across the four arrays.
const PAGE: usize = 5_000;
const LIFETIME_SECS: u64 = 300;

#[derive(Serialize)]
struct Body {
    block_add: Vec<String>,
    block_remove: Vec<String>,
    allow_add: Vec<String>,
    allow_remove: Vec<String>,
    next: String,
    has_more: bool,
    source_updated_at: String,
}

pub(crate) async fn changes(
    State(state): State<AppState>,
    Extension(request): Extension<RequestHash>,
    uri: Uri,
    body: Bytes,
) -> Result<Response, ApiError> {
    no_body(&body)?;
    let since = since_cursor(uri.query())?;
    let page = state
        .store()
        .phishing_changes(since, state.now(), PAGE)
        .await
        .map_err(|_| ApiError::Unavailable)?
        .ok_or(ApiError::Gone)?;
    let body = Body {
        block_add: page.block_add,
        block_remove: page.block_remove,
        allow_add: page.allow_add,
        allow_remove: page.allow_remove,
        next: page.next.to_string(),
        has_more: page.has_more,
        source_updated_at: rfc3339(page.source_updated_at),
    };
    respond::signed(
        &state,
        request,
        Binding::chain_independent(LIFETIME_SECS),
        &body,
    )
}

//! `GET /v1/prices` and `POST /v1/prices/history`.

use alloy_primitives::Address;
use axum::Extension;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::response::Response;
use serde::{Deserialize, Deserializer, Serialize};

use super::{PriceError, Range};
use crate::chain::SUPPORTED_CHAINS;
use crate::error::{ApiError, Reason};
use crate::request::{address, decimal_u64, invalid, json_body, no_body, required};
use crate::respond::{self, Binding};
use crate::time::rfc3339;
use crate::{AppState, RequestHash};

const LIFETIME_SECS: u64 = 300;

#[derive(Serialize)]
struct PricesBody {
    prices: Vec<PriceJson>,
    as_of: String,
}

#[derive(Serialize)]
struct PriceJson {
    chain_id: String,
    token: Option<String>,
    usd_e18: String,
    usd_24h_ago_e18: Option<String>,
}

pub(crate) async fn current(
    State(state): State<AppState>,
    Extension(request): Extension<RequestHash>,
    body: Bytes,
) -> Result<Response, ApiError> {
    no_body(&body)?;
    let (entries, as_of) = state
        .services
        .prices
        .current(state.now())
        .await
        .map_err(unavailable)?;
    let body = PricesBody {
        prices: entries
            .iter()
            .map(|entry| PriceJson {
                chain_id: entry.chain_id.to_string(),
                token: entry.token.map(|token| token.to_checksum(None)),
                usd_e18: entry.usd_e18.to_string(),
                usd_24h_ago_e18: entry.usd_24h_ago_e18.map(|price| price.to_string()),
            })
            .collect(),
        as_of: rfc3339(as_of),
    };
    respond::signed(
        &state,
        request,
        Binding::chain_independent(LIFETIME_SECS),
        &body,
    )
}

fn unavailable(_: PriceError) -> ApiError {
    ApiError::Unavailable
}

/// Tells a missing field from an explicit `null`, which here means the native coin.
fn explicit<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error> {
    Option::<String>::deserialize(deserializer).map(Some)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HistoryRequest {
    chain_id: Option<String>,
    #[serde(default, deserialize_with = "explicit")]
    token: Option<Option<String>>,
    range: Option<String>,
}

#[derive(Serialize)]
struct HistoryBody {
    points: Vec<PointJson>,
    as_of: String,
}

#[derive(Serialize)]
struct PointJson {
    t: String,
    usd_e18: String,
}

pub(crate) async fn history(
    State(state): State<AppState>,
    Extension(request): Extension<RequestHash>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Response, ApiError> {
    let parsed: HistoryRequest = json_body(&headers, &body)?;
    // Testnet tokens have no market, so only mainnets are priced.
    let chain_id = decimal_u64(
        required(parsed.chain_id.as_deref(), "chain_id")?,
        "chain_id",
    )?;
    if !SUPPORTED_CHAINS.iter().skip(5).any(|id| *id == chain_id) {
        return Err(invalid("chain_id", Reason::InvalidValue));
    }
    let token: Option<Address> = parsed
        .token
        .ok_or(invalid("token", Reason::Required))?
        .map(|token| address(&token, "token"))
        .transpose()?;
    let range = Range::parse(required(parsed.range.as_deref(), "range")?)
        .ok_or(invalid("range", Reason::InvalidValue))?;

    let (points, as_of) = state
        .services
        .prices
        .history(chain_id, token, range, state.now())
        .await
        .map_err(unavailable)?;
    let body = HistoryBody {
        points: points
            .iter()
            .map(|point| PointJson {
                t: rfc3339(point.at),
                usd_e18: point.usd_e18.to_string(),
            })
            .collect(),
        as_of: rfc3339(as_of),
    };
    respond::signed(
        &state,
        request,
        Binding::chain_independent(LIFETIME_SECS),
        &body,
    )
}

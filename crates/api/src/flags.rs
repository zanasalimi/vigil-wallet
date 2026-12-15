//! `GET /v1/flags`: the global feed of public facts about contracts.

use axum::Extension;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::Uri;
use axum::response::Response;
use serde::Serialize;
use vigil_watcher::facts::FlagFacts;
use vigil_watcher::types::Flag;

use crate::error::ApiError;
use crate::request::{no_body, since_cursor};
use crate::respond::{self, Binding};
use crate::simulation_health::SimulationHealth;
use crate::time::rfc3339;
use crate::{AppState, RequestHash};

/// The contract's page size.
const PAGE: usize = 500;
const LIFETIME_SECS: u64 = 60;

#[derive(Serialize)]
struct Body<'a> {
    flags: Vec<FlagJson<'a>>,
    next: String,
    has_more: bool,
    watcher_head: Vec<HeadJson>,
    simulation: Vec<SimulationJson>,
}

#[derive(Serialize)]
struct FlagJson<'a> {
    id: String,
    chain_id: String,
    address: String,
    kind: &'static str,
    severity: &'static str,
    block_number: String,
    published_at: String,
    facts: &'a FlagFacts,
}

/// Whether the server's last simulation probe on the chain succeeded recently. Liveness only.
#[derive(Serialize)]
struct SimulationJson {
    chain_id: String,
    ok: bool,
}

fn simulation(health: &SimulationHealth) -> Vec<SimulationJson> {
    health
        .entries()
        .into_iter()
        .map(|(chain_id, ok)| SimulationJson {
            chain_id: chain_id.to_string(),
            ok,
        })
        .collect()
}

#[derive(Serialize)]
struct HeadJson {
    chain_id: String,
    block_number: String,
}

impl<'a> From<&'a Flag> for FlagJson<'a> {
    fn from(flag: &'a Flag) -> Self {
        Self {
            id: flag.id.to_string(),
            chain_id: flag.flag.chain_id.to_string(),
            address: flag.flag.address.to_checksum(None),
            kind: flag.flag.kind.as_str(),
            severity: flag.severity.as_str(),
            block_number: flag.flag.block_number.to_string(),
            published_at: rfc3339(flag.published_at),
            facts: &flag.flag.facts,
        }
    }
}

pub(crate) async fn feed(
    State(state): State<AppState>,
    Extension(request): Extension<RequestHash>,
    uri: Uri,
    body: Bytes,
) -> Result<Response, ApiError> {
    no_body(&body)?;
    let since = since_cursor(uri.query())?;
    let store = state.store();
    let page = store
        .feed(since, state.now(), PAGE)
        .await
        .map_err(|_| ApiError::Unavailable)?
        .ok_or(ApiError::Gone)?;
    let heads = store
        .watcher_heads()
        .await
        .map_err(|_| ApiError::Unavailable)?;
    let next = page
        .flags
        .last()
        .map_or(since.unwrap_or(0), |flag| flag.id)
        .to_string();
    let body = Body {
        flags: page.flags.iter().map(FlagJson::from).collect(),
        next,
        has_more: page.has_more,
        watcher_head: heads
            .into_iter()
            .map(|head| HeadJson {
                chain_id: head.chain_id.to_string(),
                block_number: head.block_number.to_string(),
            })
            .collect(),
        simulation: simulation(&state.simulation_health()),
    };
    respond::signed(
        &state,
        request,
        Binding::chain_independent(LIFETIME_SECS),
        &body,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chain::SUPPORTED_CHAINS;

    #[test]
    fn the_feed_lists_simulation_for_every_served_chain() {
        let json =
            serde_json::to_value(simulation(&SimulationHealth::default())).unwrap_or_default();
        let expected: Vec<serde_json::Value> = SUPPORTED_CHAINS
            .iter()
            .map(|id| serde_json::json!({ "chain_id": id.to_string(), "ok": false }))
            .collect();
        assert_eq!(json, serde_json::Value::Array(expected));
    }
}

//! `GET /v1/risk/{chain}/{address}`: the risk verdict of one address, signed.
//!
//! The address is a contract the user is about to deal with, so it appears in the path. Only
//! the route template is logged, never the path.

use std::time::Duration;

use alloy_primitives::Address;
use axum::Extension;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::Uri;
use axum::response::Response;
use serde::Serialize;
use vigil_risk::facts::{AccountKind, contract_facts};
use vigil_risk::reason::{Level, ReasonCode, Verdict};
use vigil_risk::spender::assess_spender;

use crate::chain::{Chain, head_is_fresh};
use crate::error::{ApiError, Reason};
use crate::lookup::{Lookup, READ_BUDGET, Read};
use crate::request::{invalid, no_body, supported_chain};
use crate::respond::{self, Binding};
use crate::store::{SourceMatch, Store};
use crate::time::rfc3339;
use crate::{AppState, RequestHash};

const LIFETIME_SECS: u64 = 300;
const RESPONSE_BUDGET: Duration = Duration::from_millis(3_700);
const MAX_REASONS: usize = 16;
const DAY_SECS: u64 = 24 * 60 * 60;

/// Which part an address plays in what the user is about to sign.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Role {
    Spender,
    Target,
    Recipient,
}

impl Role {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Spender => "spender",
            Self::Target => "target",
            Self::Recipient => "recipient",
        }
    }

    /// Reasons about holding an allowance mean nothing for an address that is only called or
    /// paid.
    fn applies(self, code: ReasonCode) -> bool {
        self == Self::Spender
            || !matches!(
                code,
                ReasonCode::SpenderIsEoa | ReasonCode::SpenderYoung | ReasonCode::SpenderUnknown
            )
    }
}

/// The only query parameter is `role`.
fn role(query: Option<&str>) -> Result<Role, ApiError> {
    let Some(query) = query.filter(|query| !query.is_empty()) else {
        return Ok(Role::Spender);
    };
    match query.split_once('=') {
        Some(("role", "spender")) => Ok(Role::Spender),
        Some(("role", "target")) => Ok(Role::Target),
        Some(("role", "recipient")) => Ok(Role::Recipient),
        Some(("role", _)) => Err(invalid("role", Reason::InvalidValue)),
        _ => Err(ApiError::BadRequest),
    }
}

/// An EIP-55 spelling only: a lowercase or mistyped address is refused rather than looked up.
fn checksummed(text: &str) -> Result<Address, ApiError> {
    let address = text
        .parse::<Address>()
        .map_err(|_| invalid("address", Reason::InvalidFormat))?;
    if address.to_checksum(None) == text {
        Ok(address)
    } else {
        Err(invalid("address", Reason::InvalidFormat))
    }
}

pub(crate) struct Assessed {
    pub read: Read,
    pub verdict: Verdict,
}

/// Reads one address and scores it for `role`.
pub(crate) async fn assess(
    state: &AppState,
    chain: &dyn Chain,
    chain_id: u64,
    address: Address,
    role: Role,
    head: u64,
) -> Result<Assessed, ApiError> {
    assess_with(
        &state.services.lookup,
        chain,
        &state.store(),
        chain_id,
        address,
        role,
        head,
        state.now(),
    )
    .await
}

#[allow(
    clippy::too_many_arguments,
    reason = "each is a distinct input of one read"
)]
pub(crate) async fn assess_with(
    lookup: &Lookup,
    chain: &dyn Chain,
    store: &Store,
    chain_id: u64,
    address: Address,
    role: Role,
    head: u64,
    now: u64,
) -> Result<Assessed, ApiError> {
    let read = lookup
        .read(chain, store, chain_id, address, head, now, READ_BUDGET)
        .await
        .map_err(|_| ApiError::Unavailable)?;
    // Only a call target is judged as the code it runs; anyone else is a key holder.
    let read = if role == Role::Target {
        read
    } else {
        read.as_holder()
    };
    let facts = contract_facts(read.observed.clone(), now);
    let mut verdict = assess_spender(chain_id, now, address, facts);
    verdict.reasons.retain(|reason| role.applies(reason.code));
    verdict.level = verdict
        .reasons
        .iter()
        .map(|reason| reason.level)
        .max()
        .unwrap_or(Level::Safe);
    Ok(Assessed { read, verdict })
}

pub(crate) const fn level_name(level: Level) -> &'static str {
    match level {
        Level::Safe => "safe",
        Level::Caution => "caution",
        Level::Danger => "red",
    }
}

pub(crate) const fn kind_name(kind: AccountKind) -> &'static str {
    match kind {
        AccountKind::Eoa => "eoa",
        AccountKind::Contract | AccountKind::Unknown => "contract",
    }
}

pub(crate) const fn source_name(source: Option<SourceMatch>) -> &'static str {
    match source {
        Some(SourceMatch::Full) => "full",
        Some(SourceMatch::Partial) => "partial",
        Some(SourceMatch::None) => "none",
        None => "unknown",
    }
}

/// Whole days since the first block with code, for a contract whose age was found.
pub(crate) fn age_days(read: &Read, now: u64) -> Option<u64> {
    read.observed
        .first_seen_at
        .filter(|_| read.observed.kind == AccountKind::Contract)
        .map(|seen| now.saturating_sub(seen) / DAY_SECS)
}

#[derive(Serialize)]
struct Body {
    verdict: &'static str,
    chain_id: String,
    address: String,
    role: &'static str,
    level: &'static str,
    kind: &'static str,
    reasons: Vec<&'static str>,
    facts: FactsJson,
    checked_at: String,
}

#[derive(Serialize)]
struct FactsJson {
    age_days: Option<u64>,
    source: &'static str,
    upgradeable: bool,
    implementation: Option<String>,
    token_list: &'static str,
    phishing: bool,
    env_opcodes: bool,
}

pub(crate) async fn risk(
    State(state): State<AppState>,
    Extension(request): Extension<RequestHash>,
    Path((chain, address)): Path<(String, String)>,
    uri: Uri,
    body: Bytes,
) -> Result<Response, ApiError> {
    no_body(&body)?;
    let chain_id = supported_chain(&chain, "chain")?;
    let address = checksummed(&address)?;
    let role = role(uri.query())?;

    let node = state.services.chain.as_ref();
    // The lookup keeps to its own budget; this is for a head read that stalls, so the app gets
    // an answer inside its four seconds rather than waiting out the server's ten.
    let (head, Assessed { read, verdict }) = tokio::time::timeout(RESPONSE_BUDGET, async {
        let head = node
            .head(chain_id)
            .await
            .map_err(|_| ApiError::Unavailable)?;
        let head_time = node
            .block_time(chain_id, head)
            .await
            .map_err(|_| ApiError::Unavailable)?;
        if !head_is_fresh(chain_id, head_time, state.now()) {
            return Err(ApiError::Unavailable);
        }
        let assessed = assess(&state, node, chain_id, address, role, head).await?;
        Ok::<_, ApiError>((head, assessed))
    })
    .await
    .map_err(|_| ApiError::Unavailable)??;
    let now = state.now();
    let body = Body {
        verdict: "risk",
        chain_id: chain_id.to_string(),
        address: address.to_checksum(None),
        role: role.as_str(),
        level: level_name(verdict.level),
        kind: kind_name(read.observed.kind),
        reasons: verdict
            .reasons
            .iter()
            .take(MAX_REASONS)
            .map(|reason| reason.code.as_str())
            .collect(),
        facts: FactsJson {
            age_days: age_days(&read, now),
            source: source_name(read.source),
            upgradeable: read.observed.upgradeable,
            implementation: read.implementation.map(|a| a.to_checksum(None)),
            token_list: match (&read.observed.token, read.observed.kind) {
                (Some(_), _) => "listed",
                (None, AccountKind::Eoa) => "not_a_token",
                (None, _) => "unlisted",
            },
            phishing: read.observed.phishing_listed,
            // Only a simulation can see which opcodes a transaction executes.
            env_opcodes: false,
        },
        checked_at: rfc3339(read.checked_at),
    };
    respond::signed(
        &state,
        request,
        Binding {
            chain_id,
            block_number: head,
            lifetime_secs: LIFETIME_SECS,
        },
        &body,
    )
}

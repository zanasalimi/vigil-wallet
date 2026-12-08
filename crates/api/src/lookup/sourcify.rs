//! Source verification from Sourcify's HTTP API.
//!
//! The host is fixed in code, the chain and address are formatted here from validated values,
//! redirects are not followed and the response is capped, so the lookup cannot be steered to
//! another host or made to read an unbounded body.

use std::collections::HashMap;
use std::time::Duration;

use alloy_primitives::Address;
use alloy_transport_http::reqwest::{Client, StatusCode, redirect};
use serde::Deserialize;
use vigil_watcher::error::SourceError;
use vigil_watcher::provider::{RetryPolicy, with_retry};

use crate::chain::BoxFuture;
use crate::store::SourceMatch;

const DEFAULT_BASE: &str = "https://sourcify.dev/server";
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum SourcifyError {
    #[error("the verification service did not answer")]
    Unavailable,
    #[error("the verification service answered in an unexpected shape")]
    Malformed,
}

pub trait Sourcify: Send + Sync {
    fn status(
        &self,
        chain_id: u64,
        address: Address,
    ) -> BoxFuture<'_, Result<SourceMatch, SourcifyError>>;
}

pub struct HttpSourcify {
    http: Client,
    base: String,
    policy: RetryPolicy,
}

impl HttpSourcify {
    /// # Errors
    ///
    /// The HTTP client could not be built.
    pub fn new() -> Result<Self, SourcifyError> {
        Self::with_base(
            DEFAULT_BASE.to_owned(),
            RetryPolicy {
                attempts: 2,
                base_delay: Duration::from_millis(200),
                call_timeout: Duration::from_secs(4),
            },
        )
    }

    /// Points the client elsewhere, which tests use to reach a local stand-in.
    ///
    /// # Errors
    ///
    /// The HTTP client could not be built.
    pub fn with_base(base: String, policy: RetryPolicy) -> Result<Self, SourcifyError> {
        let http = Client::builder()
            .redirect(redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(policy.call_timeout)
            .build()
            .map_err(|_| SourcifyError::Unavailable)?;
        Ok(Self { http, base, policy })
    }
}

#[derive(Deserialize)]
struct Answer {
    #[serde(rename = "match")]
    matched: Option<String>,
}

/// `exact_match` is a full match, `match` a partial one, and no match means not verified.
fn parse(body: &[u8]) -> Result<SourceMatch, SourcifyError> {
    let answer: Answer = serde_json::from_slice(body).map_err(|_| SourcifyError::Malformed)?;
    match answer.matched.as_deref() {
        Some("exact_match") => Ok(SourceMatch::Full),
        Some("match") => Ok(SourceMatch::Partial),
        None => Ok(SourceMatch::None),
        Some(_) => Err(SourcifyError::Malformed),
    }
}

impl Sourcify for HttpSourcify {
    fn status(
        &self,
        chain_id: u64,
        address: Address,
    ) -> BoxFuture<'_, Result<SourceMatch, SourcifyError>> {
        Box::pin(async move {
            let url = format!(
                "{}/v2/contract/{chain_id}/{}?fields=match",
                self.base,
                address.to_checksum(None)
            );
            let body = with_retry(self.policy, || async {
                let mut response = self
                    .http
                    .get(&url)
                    .send()
                    .await
                    .map_err(|_| SourceError::Transport)?;
                match response.status() {
                    // Sourcify answers 404 for a contract it has no source for.
                    StatusCode::NOT_FOUND => return Ok(None),
                    status if status.is_success() => {}
                    status if status.is_server_error() => return Err(SourceError::Transport),
                    StatusCode::TOO_MANY_REQUESTS => return Err(SourceError::Transport),
                    _ => return Err(SourceError::Rejected),
                }
                let mut body = Vec::new();
                while let Some(chunk) =
                    response.chunk().await.map_err(|_| SourceError::Transport)?
                {
                    if body.len() + chunk.len() > MAX_RESPONSE_BYTES {
                        return Err(SourceError::Malformed);
                    }
                    body.extend_from_slice(&chunk);
                }
                Ok(Some(body))
            })
            .await
            .map_err(|error| match error {
                SourceError::Malformed => SourcifyError::Malformed,
                _ => SourcifyError::Unavailable,
            })?;
            body.map_or(Ok(SourceMatch::None), |body| parse(&body))
        })
    }
}

/// Recorded answers for tests and fixture mode. An address with no entry is not verified, as
/// on the real service.
#[derive(Debug, Clone, Default)]
pub struct FixtureSourcify {
    answers: HashMap<(u64, Address), SourceMatch>,
    down: bool,
}

impl FixtureSourcify {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with(mut self, chain_id: u64, address: Address, source: SourceMatch) -> Self {
        self.answers.insert((chain_id, address), source);
        self
    }

    /// Every call fails as an unreachable service would.
    #[must_use]
    pub fn down(mut self) -> Self {
        self.down = true;
        self
    }
}

impl Sourcify for FixtureSourcify {
    fn status(
        &self,
        chain_id: u64,
        address: Address,
    ) -> BoxFuture<'_, Result<SourceMatch, SourcifyError>> {
        Box::pin(async move {
            if self.down {
                return Err(SourcifyError::Unavailable);
            }
            Ok(self
                .answers
                .get(&(chain_id, address))
                .copied()
                .unwrap_or(SourceMatch::None))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_map_to_full_partial_and_none() {
        assert_eq!(parse(br#"{"match":"exact_match"}"#), Ok(SourceMatch::Full));
        assert_eq!(
            parse(br#"{"match":"match","extra":1}"#),
            Ok(SourceMatch::Partial)
        );
        assert_eq!(parse(br#"{"match":null}"#), Ok(SourceMatch::None));
        assert_eq!(parse(br"{}"), Ok(SourceMatch::None));
        assert_eq!(
            parse(br#"{"match":"verified"}"#),
            Err(SourcifyError::Malformed)
        );
        assert_eq!(parse(b"<html>"), Err(SourcifyError::Malformed));
    }
}

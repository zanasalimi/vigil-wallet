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
                "{}/v2/contract/{chain_id}/{}",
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
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    use super::*;

    /// Answers like the live service: a `fields` selector that names `match` is a 400, since
    /// the match is always part of the answer; no selector gets the match.
    async fn stand_in() -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    return;
                };
                let mut buffer = [0_u8; 2048];
                let read = socket.read(&mut buffer).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..read]).into_owned();
                let (status, body) = if request.contains("fields=match") {
                    ("400 Bad Request", r#"{"customCode":"invalid_parameter"}"#)
                } else {
                    ("200 OK", r#"{"match":"exact_match"}"#)
                };
                let reply = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(reply.as_bytes()).await;
            }
        });
        base
    }

    #[tokio::test]
    async fn the_request_asks_for_no_field_selector_the_service_would_refuse() {
        let policy = RetryPolicy {
            attempts: 1,
            base_delay: Duration::from_millis(1),
            call_timeout: Duration::from_secs(2),
        };
        let sourcify = HttpSourcify::with_base(stand_in().await, policy).unwrap();
        assert_eq!(
            sourcify.status(1, Address::ZERO).await,
            Ok(SourceMatch::Full)
        );
    }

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

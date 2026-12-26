//! Anonymous request protection for every `/v1` route.
//!
//! The checks run in the order the design gives them, cheapest first, so a flood pays for as
//! little server work as possible: headers, timestamp window, IP bucket, body size, proof of
//! work, nonce.

use std::net::SocketAddr;
use std::sync::Arc;

use axum::body::{Body, Bytes, HttpBody};
use axum::extract::{ConnectInfo, FromRequestParts, Request, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use http_body_util::{BodyExt, LengthLimitError, Limited};
use vigil_core::request::{RequestParts, decode_pow, is_valid_nonce, request_hash, verify_pow};

use crate::Clock;
use crate::error::ApiError;
use crate::nonce::{self, NonceEpoch};
use crate::rate_limit::{self, RouteLimiter};

/// Accepted distance between the request's timestamp and the server's clock.
pub const CLOCK_WINDOW_SECS: u64 = 120;

pub(crate) const POW_DIFFICULTY_HEADER: HeaderName =
    HeaderName::from_static("vigil-pow-difficulty");
const TIMESTAMP: &str = "vigil-timestamp";
const NONCE: &str = "vigil-nonce";
const POW: &str = "vigil-pow";

/// SHA-256 of the canonical request, which signed responses are bound to.
#[derive(Clone, Copy, Debug)]
pub struct RequestHash(pub [u8; 32]);

#[derive(Clone)]
pub(crate) struct RouteGuard {
    pub(crate) limiter: RouteLimiter,
    pub(crate) body_limit: usize,
    pub(crate) difficulty: u8,
    pub(crate) origin: Arc<str>,
    pub(crate) epoch: NonceEpoch,
    pub(crate) clock: Clock,
}

pub(crate) async fn protect(
    State(guard): State<RouteGuard>,
    request: Request,
    next: Next,
) -> Response {
    let mut response = match admit(&guard, request).await {
        Ok(request) => next.run(request).await,
        Err(error) => error.into_response(),
    };
    response.headers_mut().insert(
        POW_DIFFICULTY_HEADER,
        HeaderValue::from(u64::from(guard.difficulty)),
    );
    response
}

struct ProtocolHeaders<'a> {
    timestamp: u64,
    nonce: &'a str,
    pow: [u8; 8],
}

async fn admit(guard: &RouteGuard, request: Request) -> Result<Request, ApiError> {
    let (mut parts, body) = request.into_parts();
    // Through the extractor so a test's mock peer address is honoured as well.
    let ConnectInfo(peer) = ConnectInfo::<SocketAddr>::from_request_parts(&mut parts, &())
        .await
        .map_err(|_| ApiError::Internal)?;
    let headers = parse_headers(&parts.headers)?;
    let now = (guard.clock)();
    if headers.timestamp.abs_diff(now) > CLOCK_WINDOW_SECS || headers.timestamp < guard.epoch.get()
    {
        return Err(ApiError::ClockSkew);
    }

    // Counted before the body is read, so a client over its limit costs no memory.
    rate_limit::admit_client(&guard.limiter, peer.ip()).await?;
    let bytes = read_body(body, guard.body_limit).await?;

    // The server cannot see the origin the client used. It rebuilds the string with its own,
    // so a request made for another backend fails here, indistinguishable from a bad proof.
    let hash = request_hash(&RequestParts {
        origin: &guard.origin,
        method: parts.method.as_str(),
        path: parts.uri.path(),
        query: parts.uri.query().unwrap_or(""),
        timestamp: headers.timestamp,
        nonce: headers.nonce,
        body: &bytes,
    })
    .map_err(|_| ApiError::RequestInvalid)?;
    if !verify_pow(&hash, &headers.pow, guard.difficulty) {
        return Err(ApiError::PowInsufficient);
    }
    // After the proof of work, so unproven requests cannot use up the route's shared budget.
    rate_limit::admit_global(&guard.limiter).await?;

    match nonce::remember(&guard.limiter.redis, headers.nonce).await {
        Ok(true) => {}
        Ok(false) => return Err(ApiError::RequestInvalid),
        Err(_) => return Err(ApiError::Unavailable),
    }

    parts.extensions.insert(RequestHash(hash));
    Ok(Request::from_parts(parts, Body::from(bytes)))
}

fn parse_headers(headers: &HeaderMap) -> Result<ProtocolHeaders<'_>, ApiError> {
    let single = |name: &str| -> Result<&str, ApiError> {
        let mut values = headers.get_all(name).iter();
        match (values.next(), values.next()) {
            (Some(value), None) => value.to_str().map_err(|_| ApiError::RequestHeadersMissing),
            _ => Err(ApiError::RequestHeadersMissing),
        }
    };
    let timestamp = single(TIMESTAMP)?;
    let nonce = single(NONCE)?;
    let pow = single(POW)?;
    Ok(ProtocolHeaders {
        timestamp: parse_unsigned(timestamp).ok_or(ApiError::RequestHeadersMissing)?,
        nonce: is_valid_nonce(nonce)
            .then_some(nonce)
            .ok_or(ApiError::RequestHeadersMissing)?,
        pow: decode_pow(pow).ok_or(ApiError::RequestHeadersMissing)?,
    })
}

/// Decimal digits only: no sign, no whitespace, no leading zeros.
pub(crate) fn parse_unsigned(text: &str) -> Option<u64> {
    let canonical = !text.is_empty()
        && text.bytes().all(|b| b.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    if canonical { text.parse().ok() } else { None }
}

/// Reads at most `limit` bytes, refusing early when the declared length is already too big.
pub(crate) async fn read_body(body: Body, limit: usize) -> Result<Bytes, ApiError> {
    let declared_too_large =
        usize::try_from(body.size_hint().lower()).map_or(true, |lower| lower > limit);
    if declared_too_large {
        return Err(ApiError::PayloadTooLarge);
    }
    match Limited::new(body, limit).collect().await {
        Ok(collected) => Ok(collected.to_bytes()),
        Err(error) if error.is::<LengthLimitError>() => Err(ApiError::PayloadTooLarge),
        Err(_) => Err(ApiError::BadRequest),
    }
}

/// A route layer for routes outside request protection: only the body limit applies.
pub(crate) async fn limit_body(
    State(limit): State<usize>,
    request: Request,
    next: Next,
) -> Response {
    let (parts, body) = request.into_parts();
    match read_body(body, limit).await {
        Ok(bytes) => {
            next.run(Request::from_parts(parts, Body::from(bytes)))
                .await
        }
        Err(error) => error.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;

    use super::*;

    fn headers(pairs: &[(&'static str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.append(*name, HeaderValue::from_str(value).unwrap());
        }
        map
    }

    const GOOD: [(&str, &str); 3] = [
        (TIMESTAMP, "1765188000"),
        (NONCE, "AAAAAAAAAAAAAAAAAAAAAA"),
        (POW, "AAAAAAAAAAA"),
    ];

    #[test]
    fn accepts_exactly_the_documented_forms() {
        assert!(parse_headers(&headers(&GOOD)).is_ok());
    }

    #[test]
    fn missing_malformed_and_repeated_headers_are_refused() {
        let mut cases: Vec<Vec<(&'static str, &str)>> = Vec::new();
        for skipped in 0..3 {
            cases.push(
                GOOD.iter()
                    .enumerate()
                    .filter(|(i, _)| *i != skipped)
                    .map(|(_, pair)| *pair)
                    .collect(),
            );
        }
        for (name, value) in [
            (TIMESTAMP, "+1765188000"),
            (TIMESTAMP, "01765188000"),
            (TIMESTAMP, "1765188000.5"),
            (TIMESTAMP, ""),
            (NONCE, "AAAAAAAAAAAAAAAAAAAAAB"),
            (NONCE, "short"),
            (POW, "AAAAAAAAAAB"),
            (POW, "AAAAAAAAAA"),
        ] {
            let mut case: Vec<_> = GOOD.iter().copied().filter(|(n, _)| *n != name).collect();
            case.push((name, value));
            cases.push(case);
        }
        let mut repeated = GOOD.to_vec();
        repeated.push((NONCE, "AAAAAAAAAAAAAAAAAAAAAA"));
        cases.push(repeated);
        for case in cases {
            assert_eq!(
                parse_headers(&headers(&case)).err(),
                Some(ApiError::RequestHeadersMissing),
                "{case:?}"
            );
        }
    }

    #[tokio::test]
    async fn bodies_over_the_limit_are_refused_before_and_while_reading() {
        let declared = Body::from(vec![0_u8; 11]);
        assert_eq!(
            read_body(declared, 10).await.err(),
            Some(ApiError::PayloadTooLarge)
        );
        assert_eq!(
            read_body(Body::from(vec![0_u8; 10]), 10)
                .await
                .unwrap()
                .len(),
            10
        );
    }
}

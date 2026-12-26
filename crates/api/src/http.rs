//! Routes and the middleware every request passes through.

use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{MatchedPath, Request};
use axum::http::{HeaderName, HeaderValue, Method, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{MethodRouter, get, post};
use axum::{Extension, Router};
use uuid::Uuid;

use crate::busy;
use crate::error::{self, ApiError};
use crate::protect::{self, POW_DIFFICULTY_HEADER, RouteGuard};
use crate::rate_limit::{self, Limit, RouteLimiter};
use crate::{
    AppState, approvals, flags, health, phishing, prices, push, risk, simulate, vault_queue,
    vaults, well_known,
};

/// Upper bound for a body on routes that take a small one.
pub const MAX_BODY_BYTES: usize = 16 * 1024;
const SMALL_BODY_BYTES: usize = 1024;
/// Contract limit for `POST /v1/simulate`.
const SIMULATE_BODY_BYTES: usize = 192 * 1024;

const WINDOW: Duration = Duration::from_secs(60);

/// Sized for many users behind one carrier-grade NAT polling health, not for a single client.
pub const HEALTH_LIMIT: Limit = Limit {
    per_ip: 30,
    global: 600,
    window: WINDOW,
};

// Per-route limits are configuration, not contract. Each per-IP figure leaves room for dozens
// of users behind one carrier-grade NAT; the global figure is what the server can afford.
const KEY_LIMIT: Limit = Limit {
    per_ip: 30,
    global: 600,
    window: WINDOW,
};
const FLAGS_LIMIT: Limit = Limit {
    per_ip: 120,
    global: 6_000,
    window: WINDOW,
};
const PHISHING_LIMIT: Limit = Limit {
    per_ip: 60,
    global: 1_200,
    window: WINDOW,
};
const PRICES_LIMIT: Limit = Limit {
    per_ip: 60,
    global: 3_000,
    window: WINDOW,
};
const HISTORY_LIMIT: Limit = Limit {
    per_ip: 30,
    global: 600,
    window: WINDOW,
};
/// One launch scans every signer position, padding included, on each enabled network, so one
/// install asks for about eighty pages at once, older history included; a lower limit fails
/// that scan on every launch.
const APPROVALS_LIMIT: Limit = Limit {
    per_ip: 120,
    global: 1200,
    window: WINDOW,
};
const RISK_LIMIT: Limit = Limit {
    per_ip: 60,
    global: 1_200,
    window: WINDOW,
};
const SIMULATE_LIMIT: Limit = Limit {
    per_ip: 30,
    global: 600,
    window: WINDOW,
};
/// Registering adds a row every later wake has to reach, so it asks for four times the work of a
/// lookup, which makes holding the shared allowance down that much dearer.
const PUSH_REGISTER_EXTRA_DIFFICULTY: u8 = 2;
const PUSH_LIMIT: Limit = Limit {
    per_ip: 10,
    global: 600,
    window: WINDOW,
};
/// Registering costs the server a chain read and a table row, so it asks for four times the
/// work of a lookup: 22 bits at the default of 20.
const VAULT_WATCH_EXTRA_DIFFICULTY: u8 = 2;
/// The queue read costs a few chain reads and a log scan. An open app reads every vault slot,
/// decoys included, twice a minute: 24 reads from one phone, more from phones sharing an address.
/// The log scans behind it have their own, tighter budget.
const QUEUE_LIMIT: Limit = Limit {
    per_ip: 120,
    global: 6_000,
    window: WINDOW,
};
const QUEUE_BODY_BYTES: usize = 1024;
const VAULT_LIMIT: Limit = Limit {
    per_ip: 10,
    global: 300,
    window: WINDOW,
};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_ID: HeaderName = HeaderName::from_static("vigil-request-id");

pub fn router(state: AppState) -> Router {
    // `extra_difficulty` is added to the base proof of work, for routes that cost the server
    // more than a lookup.
    let protected_harder = |route: &'static str,
                            limit: Limit,
                            body_limit: usize,
                            extra_difficulty: u8,
                            method: MethodRouter<AppState>| {
        let protection = middleware::from_fn_with_state(
            RouteGuard {
                limiter: limiter(&state, route, limit, false),
                body_limit,
                difficulty: state
                    .services
                    .pow_difficulty
                    .saturating_add(extra_difficulty),
                origin: Arc::from(state.services.origin.as_str()),
                epoch: state.services.nonce_epoch.clone(),
                clock: Arc::clone(&state.services.clock),
            },
            protect::protect,
        );
        // Added last, so it runs first: a request at the cap is turned away before it costs
        // anything. The open routes stay outside it, so a full server still says it is alive.
        method
            .route_layer(protection)
            .route_layer(middleware::from_fn_with_state(
                Arc::clone(&state.requests),
                busy::limit,
            ))
    };
    let protected =
        |route: &'static str, limit: Limit, body_limit: usize, method: MethodRouter<AppState>| {
            protected_harder(route, limit, body_limit, 0, method)
        };
    // Routes outside request protection still have a rate limit and a body limit. The rate
    // limit runs first, so a flood is turned away before any body is read.
    let open = |route: &'static str, limit: Limit, method: MethodRouter<AppState>| {
        method
            .route_layer(middleware::from_fn_with_state(
                MAX_BODY_BYTES,
                protect::limit_body,
            ))
            .route_layer(middleware::from_fn_with_state(
                limiter(&state, route, limit, true),
                rate_limit::enforce,
            ))
    };

    let routes = Router::new()
        .route("/health", open("health", HEALTH_LIMIT, get(health::health)))
        .route(
            "/.well-known/vigil-key",
            open("vigil-key", KEY_LIMIT, get(well_known::key)),
        )
        .route(
            "/v1/flags",
            protected("flags", FLAGS_LIMIT, SMALL_BODY_BYTES, get(flags::feed)),
        )
        .route(
            "/v1/phishing-domains",
            protected(
                "phishing-domains",
                PHISHING_LIMIT,
                SMALL_BODY_BYTES,
                get(phishing::changes),
            ),
        )
        .route(
            "/v1/prices",
            protected(
                "prices",
                PRICES_LIMIT,
                SMALL_BODY_BYTES,
                get(prices::routes::current),
            ),
        )
        .route(
            "/v1/prices/history",
            protected(
                "prices-history",
                HISTORY_LIMIT,
                SMALL_BODY_BYTES,
                post(prices::routes::history),
            ),
        )
        .route(
            "/v1/approvals",
            protected(
                "approvals",
                APPROVALS_LIMIT,
                SMALL_BODY_BYTES,
                post(approvals::approvals),
            ),
        )
        .route(
            "/v1/risk/{chain}/{address}",
            protected("risk", RISK_LIMIT, SMALL_BODY_BYTES, get(risk::risk)),
        )
        .route(
            "/v1/simulate",
            protected(
                "simulate",
                SIMULATE_LIMIT,
                SIMULATE_BODY_BYTES,
                // Inside the protection, so only requests that paid for their place count.
                post(simulate::simulate).route_layer(middleware::from_fn_with_state(
                    Arc::clone(&state.simulations),
                    busy::limit,
                )),
            ),
        )
        .route(
            "/v1/push-tokens",
            protected_harder(
                "push-tokens",
                PUSH_LIMIT,
                SMALL_BODY_BYTES,
                PUSH_REGISTER_EXTRA_DIFFICULTY,
                post(push::register),
            ),
        )
        .route(
            "/v1/push-tokens/remove",
            protected(
                "push-tokens-remove",
                PUSH_LIMIT,
                SMALL_BODY_BYTES,
                post(push::remove),
            ),
        )
        .route(
            "/v1/vaults/watch",
            protected_harder(
                "vaults-watch",
                VAULT_LIMIT,
                SMALL_BODY_BYTES,
                VAULT_WATCH_EXTRA_DIFFICULTY,
                post(vaults::watch),
            ),
        )
        .route(
            "/v1/vaults/queue",
            protected(
                "vaults-queue",
                QUEUE_LIMIT,
                QUEUE_BODY_BYTES,
                post(vault_queue::queue).layer(Extension(vault_queue::LogBudget(limiter(
                    &state,
                    "vaults-queue-logs",
                    vault_queue::LOG_BUDGET,
                    false,
                )))),
            ),
        )
        .fallback(|| async { ApiError::NotFound })
        .method_not_allowed_fallback(|| async { ApiError::MethodNotAllowed })
        .with_state(state.clone());
    with_common_layers(routes, state.services.pow_difficulty)
}

fn limiter(state: &AppState, route: &'static str, limit: Limit, fail_open: bool) -> RouteLimiter {
    RouteLimiter {
        route,
        limit,
        redis: state.redis.clone(),
        hasher: Arc::clone(&state.ip_hasher),
        fail_open,
    }
}

/// The last layer added runs first: context, then the timeout.
fn with_common_layers(routes: Router, difficulty: u8) -> Router {
    routes
        .layer(middleware::from_fn(time_limit))
        .layer(middleware::from_fn_with_state(difficulty, request_context))
}

async fn request_context(
    axum::extract::State(difficulty): axum::extract::State<u8>,
    request: Request,
    next: Next,
) -> Response {
    let request_id = Uuid::new_v4();
    let started = Instant::now();
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(|path| path.as_str().to_owned());
    let method = method_name(request.method());

    let mut response = next.run(request).await;

    let error = response.extensions().get::<ApiError>().copied();
    if let Some(error) = error {
        response = error::render(error, request_id, response);
    }
    let headers = response.headers_mut();
    if let Ok(value) = HeaderValue::from_str(&request_id.to_string()) {
        headers.insert(REQUEST_ID, value);
    }
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    // Routes behind request protection have already announced theirs.
    if !headers.contains_key(POW_DIFFICULTY_HEADER) {
        headers.insert(
            POW_DIFFICULTY_HEADER,
            HeaderValue::from(u64::from(difficulty)),
        );
    }

    let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    tracing::info!(
        request_id = %request_id,
        route = route.as_deref(),
        method,
        status = response.status().as_u16(),
        latency_ms,
        error_code = error.map(ApiError::code),
        "request"
    );
    response
}

/// Extension methods are arbitrary client-chosen tokens, so they are not logged verbatim.
fn method_name(method: &Method) -> &'static str {
    match *method {
        Method::GET => "GET",
        Method::POST => "POST",
        Method::PUT => "PUT",
        Method::DELETE => "DELETE",
        Method::HEAD => "HEAD",
        Method::OPTIONS => "OPTIONS",
        Method::PATCH => "PATCH",
        Method::TRACE => "TRACE",
        Method::CONNECT => "CONNECT",
        _ => "OTHER",
    }
}

async fn time_limit(request: Request, next: Next) -> Response {
    tokio::time::timeout(REQUEST_TIMEOUT, next.run(request))
        .await
        .unwrap_or_else(|_| ApiError::Unavailable.into_response())
}

#[cfg(test)]
mod tests {
    use std::convert::Infallible;

    use axum::body::{Body, Bytes};
    use axum::http::StatusCode;
    use http_body_util::{BodyExt, Channel};
    use tower::ServiceExt;

    use super::*;

    fn app(routes: Router) -> Router {
        with_common_layers(routes, 20)
    }

    #[tokio::test(start_paused = true)]
    async fn a_request_that_outlives_the_timeout_is_unavailable() {
        let routes = Router::new().route(
            "/slow",
            get(|| async {
                tokio::time::sleep(REQUEST_TIMEOUT * 2).await;
                "late"
            }),
        );
        let response = app(routes)
            .oneshot(Request::get("/slow").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["error"]["code"], "unavailable");
    }

    #[tokio::test]
    async fn a_body_without_a_declared_length_is_cut_off_at_the_limit() {
        let routes = Router::new().route(
            "/echo",
            axum::routing::post(|| async { StatusCode::OK }).route_layer(
                middleware::from_fn_with_state(MAX_BODY_BYTES, protect::limit_body),
            ),
        );
        let response = app(routes)
            .oneshot(
                Request::post("/echo")
                    .body(streamed(MAX_BODY_BYTES + 1))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    }

    /// A body whose length is not known up front, like a chunked upload.
    fn streamed(total: usize) -> Body {
        let (mut sender, body) = Channel::<Bytes, Infallible>::new(4);
        tokio::spawn(async move {
            for _ in 0..total.div_ceil(1024) {
                if sender
                    .send_data(Bytes::from(vec![b'a'; 1024]))
                    .await
                    .is_err()
                {
                    break;
                }
            }
        });
        Body::new(body)
    }

    #[test]
    fn only_standard_methods_are_named() {
        assert_eq!(method_name(&Method::POST), "POST");
        let custom = Method::from_bytes(b"MARKER").unwrap();
        assert_eq!(method_name(&custom), "OTHER");
    }
}

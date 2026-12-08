//! Routes and the middleware every request passes through.

use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::{Body, HttpBody};
use axum::extract::{MatchedPath, Request};
use axum::http::{HeaderName, HeaderValue, Method, header};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use http_body_util::Limited;
use uuid::Uuid;

use crate::AppState;
use crate::error::{self, ApiError};
use crate::health;
use crate::rate_limit::{self, Limit, RouteLimiter};

/// Upper bound for any request body; routes that take a body may set a lower one.
pub const MAX_BODY_BYTES: usize = 16 * 1024;

/// Sized for many users behind one carrier-grade NAT polling health, not for a single client.
pub const HEALTH_LIMIT: Limit = Limit {
    per_ip: 30,
    global: 600,
    window: Duration::from_secs(60),
};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_ID: HeaderName = HeaderName::from_static("vigil-request-id");

pub fn router(state: AppState) -> Router {
    let health_limiter = RouteLimiter {
        route: "health",
        limit: HEALTH_LIMIT,
        redis: state.redis.clone(),
        hasher: Arc::clone(&state.ip_hasher),
    };
    let routes = Router::new()
        .route(
            "/health",
            get(health::health).route_layer(middleware::from_fn_with_state(
                health_limiter,
                rate_limit::enforce,
            )),
        )
        .fallback(|| async { ApiError::NotFound })
        .method_not_allowed_fallback(|| async { ApiError::MethodNotAllowed })
        .with_state(state);
    with_common_layers(routes)
}

/// The last layer added runs first: context, then the timeout, then the body limit.
fn with_common_layers(routes: Router) -> Router {
    routes
        .layer(middleware::from_fn(limit_body))
        .layer(middleware::from_fn(time_limit))
        .layer(middleware::from_fn(request_context))
}

async fn request_context(request: Request, next: Next) -> Response {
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

async fn limit_body(request: Request, next: Next) -> Response {
    let (parts, body) = request.into_parts();
    // The lower bound comes from Content-Length; bodies without one are cut off while read.
    let too_large =
        usize::try_from(body.size_hint().lower()).map_or(true, |len| len > MAX_BODY_BYTES);
    if too_large {
        return ApiError::PayloadTooLarge.into_response();
    }
    let body = Body::new(Limited::new(body, MAX_BODY_BYTES));
    next.run(Request::from_parts(parts, body)).await
}

#[cfg(test)]
mod tests {
    use std::convert::Infallible;

    use axum::body::Bytes;
    use axum::http::StatusCode;
    use http_body_util::{BodyExt, Channel};
    use tower::ServiceExt;

    use super::*;

    fn app(routes: Router) -> Router {
        with_common_layers(routes)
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
            axum::routing::post(|body: Body| async move {
                match body.collect().await {
                    Ok(_) => StatusCode::OK,
                    Err(_) => StatusCode::PAYLOAD_TOO_LARGE,
                }
            }),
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

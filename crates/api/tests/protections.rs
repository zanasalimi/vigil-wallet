#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::convert::Infallible;
use std::future::{Future, poll_fn};
use std::net::SocketAddr;
use std::task::Poll;

use axum::body::{Body, Bytes};
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{Request, StatusCode, header};
use http_body_util::Channel;
use serde_json::json;
use tower::ServiceExt;

async fn assert_error(response: axum::http::Response<Body>, status: StatusCode, code: &str) {
    assert_eq!(response.status(), status);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let request_id = response.headers()["vigil-request-id"]
        .to_str()
        .unwrap()
        .to_owned();
    let body = common::json_body(response).await;
    let message = body["error"]["message"].as_str().unwrap().to_owned();
    assert!(!message.is_empty());
    assert_eq!(
        body,
        json!({"error": {"code": code, "message": message, "request_id": request_id}})
    );
}

#[tokio::test]
async fn rejects_requests_per_contract() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;

    let unknown = common::send(&app, common::get("/v1/nothing-here")).await;
    assert_error(unknown, StatusCode::NOT_FOUND, "not_found").await;

    let wrong_method = Request::post("/health").body(Body::empty()).unwrap();
    let wrong_method = common::send(&app, wrong_method).await;
    assert_error(
        wrong_method,
        StatusCode::METHOD_NOT_ALLOWED,
        "method_not_allowed",
    )
    .await;

    let oversized = Request::get("/health")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(vec![b'a'; vigil_api::MAX_BODY_BYTES + 1]))
        .unwrap();
    let oversized = common::send(&app, oversized).await;
    assert_error(
        oversized,
        StatusCode::PAYLOAD_TOO_LARGE,
        "payload_too_large",
    )
    .await;
}

#[tokio::test]
async fn limits_each_client_ip_and_names_the_wait() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let limit = vigil_api::HEALTH_LIMIT.per_ip;

    for _ in 0..limit {
        let response = common::send(&app, common::get("/health")).await;
        assert_eq!(response.status(), StatusCode::OK);
    }
    let limited = common::send(&app, common::get("/health")).await;
    let retry_after: u64 = limited.headers()[header::RETRY_AFTER]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!((1..=vigil_api::HEALTH_LIMIT.window.as_secs()).contains(&retry_after));
    assert_error(limited, StatusCode::TOO_MANY_REQUESTS, "rate_limited").await;

    // Another address has its own bucket.
    let state = common::state(&backend).await;
    let other: SocketAddr = "198.51.100.9:40000".parse().unwrap();
    let other_client = vigil_api::router(state).layer(MockConnectInfo(other));
    let response = common::send(&other_client, common::get("/health")).await;
    assert_eq!(response.status(), StatusCode::OK);
}

/// A client over its limit must not get the server to read, or even look at, what it sends.
#[tokio::test]
async fn a_limited_client_is_turned_away_before_its_body_is_read() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    let uri = "/v1/push-tokens/remove";
    let unproven = || {
        let mut request = common::Protected::post(uri, "{}");
        request.difficulty = 0;
        request.build_unproven(|_| {})
    };
    // The route allows ten requests a window from one address. These fail the proof of work,
    // which is checked after the address is counted.
    for _ in 0..10 {
        let response = common::send(&app, unproven()).await;
        assert_ne!(response.status(), StatusCode::TOO_MANY_REQUESTS);
    }

    let mut oversized = unproven();
    *oversized.body_mut() = Body::from(vec![b'a'; vigil_api::MAX_BODY_BYTES + 1]);
    let limited = common::send(&app, oversized).await;

    assert_error(limited, StatusCode::TOO_MANY_REQUESTS, "rate_limited").await;
}

async fn capped(backend: &common::Backend, requests: usize) -> axum::Router {
    let state = common::state(backend).await;
    let client: SocketAddr = "198.51.100.10:40000".parse().unwrap();
    vigil_api::router(state.with_requests_in_flight(requests)).layer(MockConnectInfo(client))
}

#[tokio::test]
async fn a_full_server_sheds_requests_but_still_answers_health_and_the_key() {
    let backend = common::start_migrated().await;
    let app = capped(&backend, 0).await;

    for request in [
        common::Protected::get("/v1/flags"),
        common::Protected::get("/v1/prices"),
        common::Protected::post("/v1/simulate", "{}"),
        common::Protected::post("/v1/vaults/queue", "{}"),
    ] {
        let response = common::send(&app, request.build()).await;
        assert_error(response, StatusCode::SERVICE_UNAVAILABLE, "unavailable").await;
    }
    for uri in ["/health", "/.well-known/vigil-key"] {
        let response = common::send(&app, common::get(uri)).await;
        assert_eq!(response.status(), StatusCode::OK, "{uri}");
    }
}

#[tokio::test]
async fn a_request_still_sending_its_body_holds_its_place_and_gives_it_back() {
    let backend = common::start_migrated().await;
    let app = capped(&backend, 1).await;
    let mut slow = common::Protected::post("/v1/push-tokens/remove", "{}").build();
    let (_sender, body) = Channel::<Bytes, Infallible>::new(1);
    *slow.body_mut() = Body::new(body);

    // One poll is enough to take the place; the body never arrives.
    let mut first = Box::pin(app.clone().oneshot(slow));
    poll_fn(|cx| {
        assert!(first.as_mut().poll(cx).is_pending());
        Poll::Ready(())
    })
    .await;

    let shed = common::send(&app, common::Protected::get("/v1/flags").build()).await;
    assert_error(shed, StatusCode::SERVICE_UNAVAILABLE, "unavailable").await;

    drop(first);
    let served = common::send(&app, common::Protected::get("/v1/flags").build()).await;
    assert_eq!(served.status(), StatusCode::OK);
}

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::net::SocketAddr;

use axum::body::Body;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{Request, StatusCode, header};
use serde_json::json;
use vigil_api::{AppState, redis_store};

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
    let pool = common::api_pool(&backend).await;
    let redis = redis_store::connect(&backend.redis_url).await.unwrap();
    let other: SocketAddr = "198.51.100.9:40000".parse().unwrap();
    let other_client = vigil_api::router(AppState::new(pool, redis)).layer(MockConnectInfo(other));
    let response = common::send(&other_client, common::get("/health")).await;
    assert_eq!(response.status(), StatusCode::OK);
}

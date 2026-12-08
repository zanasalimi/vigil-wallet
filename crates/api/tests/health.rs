#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use axum::http::{StatusCode, header};
use serde_json::json;

#[tokio::test]
async fn reports_ok_when_postgres_and_redis_answer() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;

    let response = common::send(&app, common::get("/health")).await;

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
    let request_id = response.headers()["vigil-request-id"].to_str().unwrap();
    assert_eq!(
        uuid::Uuid::parse_str(request_id).unwrap().get_version_num(),
        4
    );
    assert_eq!(
        common::json_body(response).await,
        json!({"status": "ok", "checks": {"postgres": "ok", "redis": "ok"}})
    );
}

#[tokio::test]
async fn reports_redis_failure_and_still_answers() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    backend.redis.stop().await.unwrap();

    let response = common::send(&app, common::get("/health")).await;

    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        common::json_body(response).await,
        json!({"status": "fail", "checks": {"postgres": "ok", "redis": "fail"}})
    );
}

#[tokio::test]
async fn reports_postgres_failure() {
    let backend = common::start_migrated().await;
    let app = common::app(&backend).await;
    backend.postgres.stop().await.unwrap();

    let response = common::send(&app, common::get("/health")).await;

    assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(
        common::json_body(response).await,
        json!({"status": "fail", "checks": {"postgres": "fail", "redis": "ok"}})
    );
}

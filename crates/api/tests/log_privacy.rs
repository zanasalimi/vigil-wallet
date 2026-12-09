//! Requests carrying marker values in every header, the path, the query and the body must
//! leave no trace of them in the API's, Postgres's or Redis's logs.

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use std::io::Write;
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::Request;
use tracing_subscriber::fmt::MakeWriter;

#[derive(Clone, Default)]
struct Captured(Arc<Mutex<Vec<u8>>>);

impl Captured {
    fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }
}

impl Write for Captured {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl<'a> MakeWriter<'a> for Captured {
    type Writer = Self;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

const OWNER_ADDRESS: &str = "0x5A0b54D5dc17e0AadC383d2db43B0a0D3E029c4c";
const MARKERS: &[&str] = &[
    "mk-path-71c3",
    "mk-query-a90e",
    "mk-agent-4d21",
    "mk-cookie-e7f0",
    "mk-auth-1b5c",
    "mk-nonce-c3d8",
    "mk-pow-08aa",
    "mk-token-6e42",
    "mk-calldata-9f13",
    "mk-sql-2c7b",
    "mk-param-5ad0",
    "192.0.2.201",
    common::CLIENT_IP,
    OWNER_ADDRESS,
    "5a0b54d5dc17e0aadc383d2db43b0a0d3e029c4c",
];

const ALLOWED_FIELDS: &[&str] = &[
    "message",
    "request_id",
    "route",
    "method",
    "status",
    "latency_ms",
    "error_code",
    "chain_id",
    "component",
    "event",
    // Only the panic hook's location.
    "file",
    "line",
];

fn marked(method: &str, uri: &str, body: &str) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .header("user-agent", "mk-agent-4d21")
        .header("cookie", "session=mk-cookie-e7f0")
        .header("authorization", "Bearer mk-auth-1b5c")
        .header("x-forwarded-for", "192.0.2.201")
        .header("forwarded", "for=192.0.2.201")
        .header("vigil-nonce", "mk-nonce-c3d8")
        .header("vigil-pow", "mk-pow-08aa")
        .body(Body::from(body.to_owned()))
        .unwrap()
}

#[tokio::test]
async fn no_marker_reaches_any_log() {
    let captured = Captured::default();
    tracing::subscriber::set_global_default(vigil_api::telemetry::subscriber(
        tracing::level_filters::LevelFilter::TRACE,
        captured.clone(),
    ))
    .unwrap();

    let backend = common::start_migrated().await;
    let app = common::app_with(
        &backend,
        common::Setup {
            chain: std::sync::Arc::new(
                vigil_api::chain::FixtureChain::new()
                    .with_head(1, 10)
                    .with_clock(1, common::now() - 120, 12)
                    .with_code(
                        1,
                        OWNER_ADDRESS.parse().unwrap(),
                        5,
                        vec![0x60, 0x00].into(),
                    ),
            ),
            ..common::Setup::default()
        },
    )
    .await;

    let approvals = format!(r#"{{"chain_id":"1","owner":"{OWNER_ADDRESS}","from_block":"0"}}"#);
    let simulation = format!(r#"{{"from":"{OWNER_ADDRESS}","data":"0xmk-calldata-9f13"}}"#);
    let push = r#"{"provider":"expo","token":"ExponentPushToken[mk-token-6e42]"}"#;
    for request in [
        marked("GET", "/health?q=mk-query-a90e", ""),
        marked("GET", "/v1/mk-path-71c3?q=mk-query-a90e", ""),
        marked("POST", "/v1/approvals?q=mk-query-a90e", &approvals),
        marked("POST", "/v1/simulations", &simulation),
        marked("POST", "/v1/push-tokens", push),
        marked("POST", "/health", push),
    ] {
        common::send(&app, request).await;
    }

    // Requests that pass protection, so the handlers themselves run with marked input.
    let routed = format!(r#"{{"chain_id":"1","from":"{OWNER_ADDRESS}","tx":"mk-tx-8d21"}}"#);
    let vault =
        format!(r#"{{"chain_id":"1","safe":"{OWNER_ADDRESS}","delay_module":"{OWNER_ADDRESS}"}}"#);
    for request in [
        common::Protected::post("/v1/approvals?q=mk-query-a90e", &approvals),
        common::Protected::post("/v1/simulate?q=mk-query-a90e", &routed),
        common::Protected::post_harder("/v1/push-tokens", push, 2),
        common::Protected::post("/v1/push-tokens/remove", push),
        common::Protected::post("/v1/vaults/watch", &vault),
        common::Protected::get(&format!(
            "/v1/risk/1/{OWNER_ADDRESS}?q=mk-query-a90e&role=target"
        )),
        common::Protected::get("/v1/flags?since=mk-since-77aa"),
        common::Protected::get("/v1/phishing-domains?since=mk-since-77aa"),
    ] {
        common::send(&app, request.build()).await;
    }

    // Failing statements whose error text would quote the marker if the server echoed it.
    let pool = common::api_pool(&backend).await;
    sqlx::raw_sql("SELECT 'mk-sql-2c7b'::int")
        .execute(&pool)
        .await
        .unwrap_err();
    sqlx::query("SELECT $1::int")
        .bind("mk-param-5ad0")
        .execute(&pool)
        .await
        .unwrap_err();

    let api_logs = captured.text();
    let request_events = api_logs
        .lines()
        .filter(|line| line.contains(r#""route""#) || line.contains(r#""status""#))
        .count();
    assert!(
        request_events >= 14,
        "request events were not logged:\n{api_logs}"
    );
    assert!(
        api_logs.contains("/v1/risk/{chain}/{address}"),
        "the risk route was not logged by its template:
{api_logs}"
    );
    for line in api_logs.lines() {
        let event: serde_json::Value = serde_json::from_str(line).unwrap();
        for field in event["fields"].as_object().unwrap().keys() {
            assert!(
                ALLOWED_FIELDS.contains(&field.as_str()),
                "field {field} is not allowed: {line}"
            );
        }
    }

    let postgres_logs = common::container_logs(&backend.postgres).await;
    let redis_logs = common::container_logs(&backend.redis).await;
    for (source, logs) in [
        ("api", &api_logs),
        ("postgres", &postgres_logs),
        ("redis", &redis_logs),
    ] {
        for marker in MARKERS {
            assert!(
                !logs.to_lowercase().contains(&marker.to_lowercase()),
                "{marker} found in {source} logs"
            );
        }
    }
}

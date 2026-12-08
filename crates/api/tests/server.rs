#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "helpers outside #[test] functions should fail the test on any setup error"
)]

mod common;

use tokio::net::TcpListener;
use tokio::sync::oneshot;
use vigil_api::{AppState, probe, redis_store, server};

#[tokio::test]
async fn serves_over_tcp_and_stops_on_shutdown_signal() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let redis = redis_store::connect(&backend.redis_url).await.unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let (stop, stopped) = oneshot::channel::<()>();

    let running = tokio::spawn(server::serve(
        listener,
        vigil_api::router(AppState::new(pool, redis)),
        async move {
            let _ = stopped.await;
        },
    ));

    probe::check_health(addr).await.unwrap();

    stop.send(()).unwrap();
    running.await.unwrap();
    assert!(probe::check_health(addr).await.is_err());
}

#[tokio::test]
async fn probe_fails_when_health_is_failing() {
    let backend = common::start_migrated().await;
    let pool = common::api_pool(&backend).await;
    let redis = redis_store::connect(&backend.redis_url).await.unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(server::serve(
        listener,
        vigil_api::router(AppState::new(pool, redis)),
        std::future::pending(),
    ));
    backend.redis.stop().await.unwrap();

    assert!(matches!(
        probe::check_health(addr).await,
        Err(probe::ProbeError::Unhealthy)
    ));
}

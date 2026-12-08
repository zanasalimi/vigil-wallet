//! Real Postgres and Redis containers configured exactly as in `docker-compose.yml`: the same
//! init script, Redis config and healthchecks, with throwaway credentials per test.

#![allow(
    dead_code,
    reason = "each test binary uses a different subset of these helpers"
)]

use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::connect_info::MockConnectInfo;
use axum::http::{Request, Response};
use http_body_util::BodyExt;
use secrecy::SecretString;
use sqlx::PgPool;
use testcontainers::core::{ContainerPort, Healthcheck, WaitFor};
use testcontainers::runners::AsyncRunner;
use testcontainers::{ContainerAsync, CopyDataSource, GenericImage, ImageExt};
use tower::ServiceExt;
use vigil_api::{AppState, db, redis_store};

pub const POSTGRES_IMAGE: &str = "postgres";
pub const POSTGRES_TAG: &str = "18.7-alpine";
pub const REDIS_IMAGE: &str = "redis";
pub const REDIS_TAG: &str = "7.4.9-alpine";

pub const CLIENT_IP: &str = "203.0.113.77";

pub struct Backend {
    pub postgres: ContainerAsync<GenericImage>,
    pub redis: ContainerAsync<GenericImage>,
    pub owner_url: SecretString,
    pub api_url: SecretString,
    pub redis_url: SecretString,
}

fn repo_file(relative: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(relative)
}

fn throwaway_secret() -> String {
    let mut bytes = [0_u8; 24];
    getrandom::fill(&mut bytes).unwrap();
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn health_check(command: &str) -> Healthcheck {
    Healthcheck::cmd_shell(command)
        .with_interval(Duration::from_millis(500))
        .with_timeout(Duration::from_secs(2))
        .with_retries(120)
}

pub async fn start() -> Backend {
    let owner_password = throwaway_secret();
    let api_password = throwaway_secret();
    let redis_password = throwaway_secret();

    let postgres = GenericImage::new(POSTGRES_IMAGE, POSTGRES_TAG)
        .with_exposed_port(ContainerPort::Tcp(5432))
        .with_wait_for(WaitFor::healthcheck())
        .with_env_var("POSTGRES_USER", "vigil")
        .with_env_var("POSTGRES_DB", "vigil")
        .with_env_var("POSTGRES_PASSWORD", &owner_password)
        .with_env_var("VIGIL_API_DB_PASSWORD", &api_password)
        .with_copy_to(
            "/docker-entrypoint-initdb.d/init.sh",
            CopyDataSource::from(repo_file("docker/postgres/init.sh")),
        )
        // Over TCP only: during init the server listens on its Unix socket alone.
        .with_health_check(health_check("pg_isready -h 127.0.0.1 -U vigil -d vigil"))
        .start()
        .await
        .unwrap();

    let redis = GenericImage::new(REDIS_IMAGE, REDIS_TAG)
        .with_exposed_port(ContainerPort::Tcp(6379))
        .with_wait_for(WaitFor::healthcheck())
        .with_env_var("REDISCLI_AUTH", &redis_password)
        .with_copy_to(
            "/usr/local/etc/redis/redis.conf",
            CopyDataSource::from(repo_file("docker/redis/redis.conf")),
        )
        .with_cmd([
            "sh",
            "-c",
            "exec docker-entrypoint.sh redis-server /usr/local/etc/redis/redis.conf \
             --requirepass \"$REDISCLI_AUTH\"",
        ])
        .with_health_check(health_check("redis-cli ping | grep -q PONG"))
        .start()
        .await
        .unwrap();

    let pg_port = postgres.get_host_port_ipv4(5432).await.unwrap();
    let redis_port = redis.get_host_port_ipv4(6379).await.unwrap();

    Backend {
        postgres,
        redis,
        owner_url: format!("postgres://vigil:{owner_password}@127.0.0.1:{pg_port}/vigil").into(),
        api_url: format!("postgres://vigil_api:{api_password}@127.0.0.1:{pg_port}/vigil").into(),
        redis_url: format!("redis://:{redis_password}@127.0.0.1:{redis_port}").into(),
    }
}

/// A backend whose schema has been brought up by the same runner as the `migrate` service.
pub async fn start_migrated() -> Backend {
    let backend = start().await;
    db::migrate(&backend.owner_url).await.unwrap();
    backend
}

pub async fn api_pool(backend: &Backend) -> PgPool {
    db::connect_api(&backend.api_url).await.unwrap()
}

pub async fn app(backend: &Backend) -> Router {
    let pool = api_pool(backend).await;
    let redis = redis_store::connect(&backend.redis_url).await.unwrap();
    let client: SocketAddr = format!("{CLIENT_IP}:40000").parse().unwrap();
    vigil_api::router(AppState::new(pool, redis)).layer(MockConnectInfo(client))
}

pub async fn send(app: &Router, request: Request<Body>) -> Response<Body> {
    app.clone().oneshot(request).await.unwrap()
}

pub fn get(uri: &str) -> Request<Body> {
    Request::get(uri).body(Body::empty()).unwrap()
}

pub async fn json_body(response: Response<Body>) -> serde_json::Value {
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    serde_json::from_slice(&bytes).unwrap()
}

pub async fn container_logs(container: &ContainerAsync<GenericImage>) -> String {
    let mut logs = container.stdout_to_vec().await.unwrap();
    logs.extend(container.stderr_to_vec().await.unwrap());
    String::from_utf8_lossy(&logs).into_owned()
}

//! Real Postgres and Redis containers configured exactly as in `docker-compose.yml`: the same
//! init script, Redis config and healthchecks, with throwaway credentials per test.

#![allow(
    dead_code,
    reason = "each test binary uses a different subset of these helpers"
)]

pub mod vault;

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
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
use vigil_api::chain::{Chain, FixtureChain};
use vigil_api::lookup::{FixtureSourcify, Lookup, Sourcify};
use vigil_api::nonce::NonceEpoch;
use vigil_api::prices::{PriceSource, Prices, TokenList};
use vigil_api::signing::Signer;
use vigil_api::{AppState, Clock, ScanSettings, Services, db, redis_store};
use vigil_core::signed_response::{Binding as Bind, TrustAnchor, verify};
use vigil_risk::tokens::TokenLists;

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

pub const ORIGIN: &str = "https://api.vigil.test";
/// Low enough that solving a proof takes microseconds in a debug build.
pub const TEST_DIFFICULTY: u8 = 6;
pub const SIGNER_SEED: [u8; 32] = [7; 32];

/// The collaborators a test swaps out; everything else is fixed.
pub struct Setup {
    pub chain: Arc<dyn Chain>,
    pub prices: Option<Arc<dyn PriceSource>>,
    pub sourcify: Arc<dyn Sourcify>,
    pub scan: ScanSettings,
    pub clock: Clock,
}

impl Default for Setup {
    fn default() -> Self {
        Self {
            chain: Arc::new(FixtureChain::new()),
            prices: None,
            clock: vigil_api::system_clock(),
            sourcify: Arc::new(FixtureSourcify::new()),
            scan: ScanSettings::default(),
        }
    }
}

pub async fn state_with(backend: &Backend, setup: Setup) -> AppState {
    let pool = api_pool(backend).await;
    let redis = redis_store::connect(&backend.redis_url).await.unwrap();
    let epoch_redis = redis_store::connect(&backend.redis_url).await.unwrap();
    let nonce_epoch = NonceEpoch::start(epoch_redis, setup.clock.clone())
        .await
        .unwrap();
    let services = Services {
        origin: ORIGIN.to_owned(),
        pow_difficulty: TEST_DIFFICULTY,
        signer: Signer::from_seed(&SIGNER_SEED),
        chain: setup.chain,
        prices: Prices::new(setup.prices, TokenList::embedded().unwrap()),
        clock: setup.clock,
        nonce_epoch,
        lookup: Lookup::new(setup.sourcify, TokenLists::embedded().unwrap()),
        scan: setup.scan,
        indexer: None,
    };
    AppState::new(pool, redis, services)
}

pub async fn state(backend: &Backend) -> AppState {
    state_with(backend, Setup::default()).await
}

pub async fn app_with(backend: &Backend, setup: Setup) -> Router {
    let client: SocketAddr = format!("{CLIENT_IP}:40000").parse().unwrap();
    vigil_api::router(state_with(backend, setup).await).layer(MockConnectInfo(client))
}

pub async fn app(backend: &Backend) -> Router {
    app_with(backend, Setup::default()).await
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

/// A recorded simulator state whose block is stamped with the present, because the server
/// refuses a head that is not recent and the recordings are older than that.
pub fn at_present(json: &str) -> vigil_simulator::Fixture {
    let mut doc: serde_json::Value = serde_json::from_str(json).unwrap();
    *doc.pointer_mut("/block/timestamp").unwrap() =
        serde_json::Value::from(format!("{:#x}", now()));
    vigil_simulator::Fixture::from_json(&doc.to_string()).unwrap()
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

pub fn fresh_nonce() -> String {
    let mut bytes = [0_u8; 16];
    getrandom::fill(&mut bytes).unwrap();
    base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, bytes)
}

/// The pieces of a protected request a test may want to tamper with.
#[derive(Clone)]
pub struct Protected {
    pub method: &'static str,
    pub uri: String,
    pub body: Option<String>,
    pub timestamp: u64,
    pub nonce: String,
    pub origin: String,
    pub difficulty: u8,
}

impl Protected {
    pub fn new(method: &'static str, uri: &str, body: Option<&str>) -> Self {
        Self {
            method,
            uri: uri.to_owned(),
            body: body.map(str::to_owned),
            timestamp: now(),
            nonce: fresh_nonce(),
            origin: ORIGIN.to_owned(),
            difficulty: TEST_DIFFICULTY,
        }
    }

    pub fn get(uri: &str) -> Self {
        Self::new("GET", uri, None)
    }

    pub fn post(uri: &str, body: &str) -> Self {
        Self::new("POST", uri, Some(body))
    }

    /// A request to a route that asks for more work than a lookup, by `extra` bits.
    pub fn post_harder(uri: &str, body: &str, extra: u8) -> Self {
        let mut request = Self::post(uri, body);
        request.difficulty = TEST_DIFFICULTY + extra;
        request
    }

    /// The request hash the response must be bound to.
    pub fn hash(&self) -> [u8; 32] {
        let (path, query) = self.uri.split_once('?').unwrap_or((&self.uri, ""));
        vigil_core::request::request_hash(&vigil_core::request::RequestParts {
            origin: &self.origin,
            method: self.method,
            path,
            query,
            timestamp: self.timestamp,
            nonce: &self.nonce,
            body: self.body.as_deref().unwrap_or("").as_bytes(),
        })
        .unwrap()
    }

    fn solve(&self) -> [u8; 8] {
        vigil_core::request::solve_pow(&self.hash(), self.difficulty).unwrap()
    }

    pub fn build(&self) -> Request<Body> {
        self.build_with(self.solve())
    }

    /// The proof is solved for `self`, but `deliver` changes what is sent with it. The nonce is
    /// drawn again until that proof falls short for what the server will hash: at the test
    /// difficulty one altered request in 64 would otherwise be accepted by chance.
    pub fn build_unproven(mut self, deliver: impl Fn(&mut Self)) -> Request<Body> {
        loop {
            self.nonce = fresh_nonce();
            let pow = self.solve();
            let mut sent = self.clone();
            deliver(&mut sent);
            if !vigil_core::request::verify_pow(&sent.hash(), &pow, TEST_DIFFICULTY) {
                return sent.build_with(pow);
            }
        }
    }

    fn build_with(&self, pow: [u8; 8]) -> Request<Body> {
        let builder = Request::builder()
            .method(self.method)
            .uri(&self.uri)
            .header("vigil-timestamp", self.timestamp.to_string())
            .header("vigil-nonce", &self.nonce)
            .header("vigil-pow", vigil_core::request::encode_pow(&pow));
        match &self.body {
            Some(body) => builder
                .header("content-type", "application/json")
                .body(Body::from(body.clone())),
            None => builder.body(Body::empty()),
        }
        .unwrap()
    }
}

/// Sends a protected request and, for a 200, checks the envelope against the server key and the
/// request it answered. Returns the status and the verified body.
pub async fn call(
    app: &Router,
    request: &Protected,
) -> (axum::http::StatusCode, serde_json::Value) {
    call_bound(app, request, Bind::ChainIndependent).await
}

pub async fn call_bound(
    app: &Router,
    request: &Protected,
    binding: Bind,
) -> (axum::http::StatusCode, serde_json::Value) {
    let response = send(app, request.build()).await;
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    if status != axum::http::StatusCode::OK {
        let value = if bytes.is_empty() {
            serde_json::Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap()
        };
        return (status, value);
    }
    let verified = verify_envelope(&bytes, &request.hash(), &binding);
    (status, serde_json::from_slice(&verified.body).unwrap())
}

pub fn verify_envelope(
    envelope: &[u8],
    request_hash: &[u8; 32],
    binding: &Bind,
) -> vigil_core::signed_response::VerifiedResponse {
    let public = Signer::from_seed(&SIGNER_SEED).verifying_key();
    let anchor = TrustAnchor::custom(public.as_bytes()).unwrap();
    verify(envelope, request_hash, binding, &anchor, now()).unwrap()
}

/// For routes that answer 204: the status and nothing to verify.
pub async fn send_protected(
    app: &Router,
    request: &Protected,
) -> (axum::http::StatusCode, Vec<u8>) {
    let response = send(app, request.build()).await;
    let status = response.status();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, bytes.to_vec())
}

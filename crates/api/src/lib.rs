//! Vigil's HTTP API: an anonymous, stateless-per-user service in front of Postgres and Redis.

#![forbid(unsafe_code)]

pub mod config;
pub mod db;
pub mod error;
mod health;
mod http;
pub mod probe;
mod rate_limit;
pub mod redis_store;
mod retry;
pub mod server;
pub mod store;
pub mod telemetry;

use std::sync::Arc;

use redis::aio::ConnectionManager;
use sqlx::PgPool;

pub use http::{HEALTH_LIMIT, MAX_BODY_BYTES, router};
pub use rate_limit::Limit;

#[derive(Clone)]
pub struct AppState {
    pool: PgPool,
    redis: ConnectionManager,
    ip_hasher: Arc<rate_limit::IpHasher>,
}

impl AppState {
    pub fn new(pool: PgPool, redis: ConnectionManager) -> Self {
        Self {
            pool,
            redis,
            ip_hasher: Arc::default(),
        }
    }
}

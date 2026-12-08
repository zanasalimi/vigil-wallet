//! The Redis connection shared by rate limiting and the health check.

use std::time::Duration;

use redis::aio::{ConnectionManager, ConnectionManagerConfig};
use secrecy::{ExposeSecret, SecretString};

use crate::retry::with_retries;

const CONNECTION_TIMEOUT: Duration = Duration::from_secs(1);
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(1);
const RECONNECT_ATTEMPTS: usize = 3;

#[derive(Debug, thiserror::Error)]
pub enum RedisError {
    #[error("REDIS_URL could not be parsed")]
    InvalidUrl,
    #[error("could not connect to Redis")]
    Connect,
}

pub async fn connect(url: &SecretString) -> Result<ConnectionManager, RedisError> {
    let client = redis::Client::open(url.expose_secret()).map_err(|_| RedisError::InvalidUrl)?;
    let config = ConnectionManagerConfig::new()
        .set_connection_timeout(CONNECTION_TIMEOUT)
        .set_response_timeout(RESPONSE_TIMEOUT)
        .set_number_of_retries(RECONNECT_ATTEMPTS);
    with_retries(|| ConnectionManager::new_with_config(client.clone(), config.clone()))
        .await
        .map_err(|_| RedisError::Connect)
}

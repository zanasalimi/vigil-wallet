//! The container healthcheck: asks the running API's `/health` over loopback.
//!
//! A hand-written request keeps an HTTP client and its TLS stack out of the binary.

use std::net::SocketAddr;
use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const PROBE_TIMEOUT: Duration = Duration::from_secs(3);
const REQUEST: &[u8] = b"GET /health HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n";
const HEALTHY_STATUS_LINE: &[u8] = b"HTTP/1.1 200 ";

#[derive(Debug, thiserror::Error)]
pub enum ProbeError {
    #[error("the API did not answer")]
    Unreachable,
    #[error("the API reported itself unhealthy")]
    Unhealthy,
}

pub async fn check_health(addr: SocketAddr) -> Result<(), ProbeError> {
    let exchange = async {
        let mut stream = TcpStream::connect(addr).await?;
        stream.write_all(REQUEST).await?;
        let mut status_line = [0_u8; HEALTHY_STATUS_LINE.len()];
        stream.read_exact(&mut status_line).await?;
        Ok::<_, std::io::Error>(status_line)
    };
    let status_line = tokio::time::timeout(PROBE_TIMEOUT, exchange)
        .await
        .map_err(|_| ProbeError::Unreachable)?
        .map_err(|_| ProbeError::Unreachable)?;
    if status_line == HEALTHY_STATUS_LINE {
        Ok(())
    } else {
        Err(ProbeError::Unhealthy)
    }
}

//! The HTTP/1.1 accept loop with header and drain timeouts, and graceful shutdown.
//!
//! `axum::serve` gives hyper no timer, which leaves header reads unbounded; a client trickling
//! headers could hold a connection open forever.

use std::pin::pin;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Body;
use axum::extract::ConnectInfo;
use hyper::body::Incoming;
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::server::graceful::GracefulShutdown;
use tokio::net::TcpListener;
use tokio::sync::Semaphore;
use tower::Service;

const HEADER_READ_TIMEOUT: Duration = Duration::from_secs(10);
/// Longer than the request timeout, so in-flight requests finish before the process exits.
const DRAIN_TIMEOUT: Duration = Duration::from_secs(15);
const ACCEPT_ERROR_BACKOFF: Duration = Duration::from_millis(100);
/// Connections held open at once. Each costs a descriptor and its buffers, and an idle one is
/// closed only after the header timeout.
const MAX_CONNECTIONS: usize = 4_096;

/// Serves `app` until `shutdown` completes, then stops accepting and lets open requests finish.
pub async fn serve(listener: TcpListener, app: Router, shutdown: impl Future<Output = ()>) {
    serve_capped(listener, app, shutdown, MAX_CONNECTIONS).await;
}

async fn serve_capped(
    listener: TcpListener,
    app: Router,
    shutdown: impl Future<Output = ()>,
    max_connections: usize,
) {
    let graceful = GracefulShutdown::new();
    let mut http = http1::Builder::new();
    http.timer(TokioTimer::new())
        .header_read_timeout(HEADER_READ_TIMEOUT);
    let mut shutdown = pin!(shutdown);
    let places = Arc::new(Semaphore::new(max_connections));

    loop {
        let (stream, peer) = tokio::select! {
            accepted = listener.accept() => match accepted {
                Ok(connection) => connection,
                Err(_) => {
                    // Usually descriptor exhaustion; pausing lets connections close.
                    tracing::warn!(event = "accept_failed", "could not accept a connection");
                    tokio::time::sleep(ACCEPT_ERROR_BACKOFF).await;
                    continue;
                }
            },
            () = &mut shutdown => break,
        };
        // Over the cap the connection is closed at once, which costs less than leaving it to
        // wait in the accept queue.
        let Ok(place) = Arc::clone(&places).try_acquire_owned() else {
            continue;
        };
        let app = app.clone();
        let service = hyper::service::service_fn(move |request: hyper::Request<Incoming>| {
            let mut request = request.map(Body::new);
            request.extensions_mut().insert(ConnectInfo(peer));
            app.clone().call(request)
        });
        let connection = http.serve_connection(TokioIo::new(stream), service);
        let connection = graceful.watch(connection);
        tokio::spawn(async move {
            let _place = place;
            if connection.await.is_err() {
                tracing::debug!(
                    event = "connection_failed",
                    "a connection ended with an error"
                );
            }
        });
    }

    drop(listener);
    tracing::info!(event = "shutdown_started", "draining open connections");
    if tokio::time::timeout(DRAIN_TIMEOUT, graceful.shutdown())
        .await
        .is_err()
    {
        tracing::warn!(
            event = "shutdown_drain_timed_out",
            "closed connections still in use"
        );
    }
}

/// Resolves on Ctrl-C or, on Unix, SIGTERM from the container runtime.
pub async fn shutdown_signal() {
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_err() {
            tracing::warn!(event = "signal_unavailable", "cannot listen for Ctrl-C");
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => {
                tracing::warn!(event = "signal_unavailable", "cannot listen for SIGTERM");
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        () = ctrl_c => {}
        () = terminate => {}
    }
}

#[cfg(test)]
mod tests {
    use axum::routing::get;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    use super::*;

    /// What the server sends back to one request on a new connection; nothing if it hangs up.
    async fn answer(address: std::net::SocketAddr) -> String {
        let mut stream = TcpStream::connect(address).await.unwrap();
        let mut reply = Vec::new();
        // A refused connection may already be closed, so neither step has to succeed.
        let _ = stream
            .write_all(b"GET / HTTP/1.1\r\nhost: test\r\nconnection: close\r\n\r\n")
            .await;
        let _ = stream.read_to_end(&mut reply).await;
        String::from_utf8_lossy(&reply).into_owned()
    }

    #[tokio::test]
    async fn a_connection_over_the_cap_is_closed_and_a_freed_place_is_used_again() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new().route("/", get(|| async { "up" }));
        tokio::spawn(serve_capped(listener, app, std::future::pending(), 1));

        // Accepted in order of arrival, so this one holds the only place.
        let held = TcpStream::connect(address).await.unwrap();
        assert_eq!(answer(address).await, "");

        drop(held);
        // The server gives the place back once it has seen the connection close.
        let served = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let reply = answer(address).await;
                if !reply.is_empty() {
                    break reply;
                }
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert!(served.starts_with("HTTP/1.1 200"), "{served}");
    }
}

//! Caps on how much work runs at once.
//!
//! The rate limits alone do not bound the server's work: many senders under their own limits
//! still add up. There is one cap on protected requests, whose bodies and handlers hold memory,
//! and a smaller one on simulations, each of which holds a blocking thread and a copy of forked
//! state for up to the response budget. At a cap a request is answered "unavailable" at once,
//! which the app shows as "couldn't check", instead of queueing behind work that may never
//! finish.

use std::sync::Arc;

use axum::extract::{Request, State};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use tokio::sync::Semaphore;

use crate::error::ApiError;

/// Simulations in flight across the whole server.
pub(crate) const MAX_SIMULATIONS: usize = 16;

/// Protected requests in flight across the whole server, from before the body is read until
/// the answer is built. It bounds what bodies and handlers hold in memory together.
pub(crate) const MAX_REQUESTS: usize = 256;

pub(crate) async fn limit(
    State(slots): State<Arc<Semaphore>>,
    request: Request,
    next: Next,
) -> Response {
    // Held until the response is built, and released on every path, including a dropped request.
    let Ok(_slot) = slots.try_acquire_owned() else {
        return ApiError::Unavailable.into_response();
    };
    next.run(request).await
}

#[cfg(test)]
mod tests {
    use axum::Router;
    use axum::body::Body;
    use axum::http::StatusCode;
    use axum::middleware;
    use axum::routing::get;
    use tower::ServiceExt;

    use super::*;

    fn app(slots: &Arc<Semaphore>) -> Router {
        Router::new()
            .route("/", get(|| async { "done" }))
            .layer(middleware::from_fn_with_state(Arc::clone(slots), limit))
    }

    async fn status(app: Router) -> StatusCode {
        let request = Request::get("/").body(Body::empty()).unwrap();
        app.oneshot(request).await.unwrap().status()
    }

    #[tokio::test]
    async fn a_full_server_answers_unavailable_instead_of_waiting() {
        let slots = Arc::new(Semaphore::new(1));
        let taken = Arc::clone(&slots).try_acquire_owned().unwrap();
        assert_eq!(status(app(&slots)).await, StatusCode::SERVICE_UNAVAILABLE);
        drop(taken);
        assert_eq!(status(app(&slots)).await, StatusCode::OK);
    }

    #[tokio::test]
    async fn a_finished_request_gives_its_slot_back() {
        let slots = Arc::new(Semaphore::new(1));
        assert_eq!(status(app(&slots)).await, StatusCode::OK);
        assert_eq!(status(app(&slots)).await, StatusCode::OK);
        assert_eq!(slots.available_permits(), 1);
    }

    #[tokio::test]
    async fn exactly_the_cap_runs_at_once_and_the_next_is_told_to_retry_later() {
        let slots = Arc::new(Semaphore::new(MAX_SIMULATIONS));
        let running: Vec<_> = (0..MAX_SIMULATIONS)
            .map(|_| Arc::clone(&slots).try_acquire_owned().unwrap())
            .collect();

        let response = app(&slots)
            .oneshot(Request::get("/").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);

        drop(running);
        assert_eq!(slots.available_permits(), MAX_SIMULATIONS);
        assert_eq!(status(app(&slots)).await, StatusCode::OK);
    }

    #[tokio::test]
    async fn a_request_dropped_before_it_finishes_gives_its_slot_back() {
        let slots = Arc::new(Semaphore::new(1));
        let hung = Router::new()
            .route("/", get(std::future::pending::<&'static str>))
            .layer(middleware::from_fn_with_state(Arc::clone(&slots), limit));
        let request = Request::get("/").body(Body::empty()).unwrap();
        let waited =
            tokio::time::timeout(std::time::Duration::from_millis(50), hung.oneshot(request)).await;
        assert!(waited.is_err());
        assert_eq!(slots.available_permits(), 1);
    }
}

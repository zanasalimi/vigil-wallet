//! API errors and their rendering into the contract's error body.
//!
//! A handler or middleware returns an [`ApiError`]; its response carries only the status and
//! the error itself as an extension. The outermost middleware renders the body, because only
//! it knows the request ID the body must quote.

use axum::body::Body;
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use serde::Serialize;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ApiError {
    #[error("no such route")]
    NotFound,
    #[error("method not allowed on this route")]
    MethodNotAllowed,
    #[error("request body over the route's limit")]
    PayloadTooLarge,
    #[error("rate limit reached")]
    RateLimited { retry_after_secs: u64 },
    #[error("unexpected server error")]
    Internal,
    #[error("a dependency is unavailable")]
    Unavailable,
}

impl ApiError {
    pub fn code(self) -> &'static str {
        match self {
            Self::NotFound => "not_found",
            Self::MethodNotAllowed => "method_not_allowed",
            Self::PayloadTooLarge => "payload_too_large",
            Self::RateLimited { .. } => "rate_limited",
            Self::Internal => "internal",
            Self::Unavailable => "unavailable",
        }
    }

    pub fn status(self) -> StatusCode {
        match self {
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::MethodNotAllowed => StatusCode::METHOD_NOT_ALLOWED,
            Self::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::RateLimited { .. } => StatusCode::TOO_MANY_REQUESTS,
            Self::Internal => StatusCode::INTERNAL_SERVER_ERROR,
            Self::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        }
    }

    /// The fixed sentence shown to clients; it never echoes input.
    fn message(self) -> &'static str {
        match self {
            Self::NotFound => "There is no such route.",
            Self::MethodNotAllowed => "The route does not accept this method.",
            Self::PayloadTooLarge => "The request body is too large.",
            Self::RateLimited { .. } => "Too many requests. Retry after the time given.",
            Self::Internal => "The server hit an unexpected error.",
            Self::Unavailable => "The service is temporarily unavailable. Retry later.",
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut response = self.status().into_response();
        if let Self::RateLimited { retry_after_secs } = self {
            response
                .headers_mut()
                .insert(header::RETRY_AFTER, HeaderValue::from(retry_after_secs));
        }
        response.extensions_mut().insert(self);
        response
    }
}

#[derive(Serialize)]
struct ErrorBody {
    error: ErrorDetail,
}

#[derive(Serialize)]
struct ErrorDetail {
    code: &'static str,
    message: &'static str,
    request_id: String,
}

/// Replaces the body of an error response with the contract's error body, keeping its status
/// and headers.
pub(crate) fn render(error: ApiError, request_id: Uuid, response: Response) -> Response {
    let (mut parts, _) = response.into_parts();
    let body = ErrorBody {
        error: ErrorDetail {
            code: error.code(),
            message: error.message(),
            request_id: request_id.to_string(),
        },
    };
    let Ok(bytes) = serde_json::to_vec(&body) else {
        parts.status = StatusCode::INTERNAL_SERVER_ERROR;
        return Response::from_parts(parts, Body::empty());
    };
    parts.headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    Response::from_parts(parts, Body::from(bytes))
}

#[cfg(test)]
mod tests {
    use http_body_util::BodyExt;
    use serde_json::json;

    use super::*;

    const ALL: [ApiError; 6] = [
        ApiError::NotFound,
        ApiError::MethodNotAllowed,
        ApiError::PayloadTooLarge,
        ApiError::RateLimited {
            retry_after_secs: 7,
        },
        ApiError::Internal,
        ApiError::Unavailable,
    ];

    #[test]
    fn codes_and_statuses_match_the_contract() {
        let pairs: Vec<_> = ALL
            .iter()
            .map(|e| (e.code(), e.status().as_u16()))
            .collect();
        assert_eq!(
            pairs,
            [
                ("not_found", 404),
                ("method_not_allowed", 405),
                ("payload_too_large", 413),
                ("rate_limited", 429),
                ("internal", 500),
                ("unavailable", 503),
            ]
        );
    }

    #[tokio::test]
    async fn renders_the_contract_body() {
        let request_id = Uuid::new_v4();
        for error in ALL {
            let response = render(error, request_id, error.into_response());
            assert_eq!(response.status(), error.status());
            assert_eq!(response.headers()[header::CONTENT_TYPE], "application/json");
            let bytes = response.into_body().collect().await.unwrap().to_bytes();
            let body: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(
                body,
                json!({"error": {
                    "code": error.code(),
                    "message": error.message(),
                    "request_id": request_id.to_string(),
                }})
            );
        }
    }

    #[test]
    fn rate_limited_names_the_wait() {
        let response = ApiError::RateLimited {
            retry_after_secs: 42,
        }
        .into_response();
        assert_eq!(response.headers()[header::RETRY_AFTER], "42");
    }
}

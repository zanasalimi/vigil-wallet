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

/// Why one field of a well-formed request was refused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reason {
    Required,
    InvalidFormat,
    InvalidValue,
    TooShort,
    TooLong,
    OutOfRange,
}

impl Reason {
    fn as_str(self) -> &'static str {
        match self {
            Self::Required => "required",
            Self::InvalidFormat => "invalid_format",
            Self::InvalidValue => "invalid_value",
            Self::TooShort => "too_short",
            Self::TooLong => "too_long",
            Self::OutOfRange => "out_of_range",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, thiserror::Error)]
pub enum ApiError {
    #[error("malformed request body")]
    BadRequest,
    #[error("a field is invalid")]
    ValidationFailed { field: &'static str, reason: Reason },
    #[error("protocol headers missing or malformed")]
    RequestHeadersMissing,
    #[error("request replayed or addressed to another server")]
    RequestInvalid,
    #[error("timestamp outside the accepted window")]
    ClockSkew,
    #[error("proof of work below the route's difficulty")]
    PowInsufficient,
    #[error("no such route")]
    NotFound,
    #[error("method not allowed on this route")]
    MethodNotAllowed,
    #[error("cursor older than the retention")]
    Gone,
    #[error("request body over the route's limit")]
    PayloadTooLarge,
    #[error("body is not application/json")]
    UnsupportedMediaType,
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
            Self::BadRequest => "bad_request",
            Self::ValidationFailed { .. } => "validation_failed",
            Self::RequestHeadersMissing => "request_headers_missing",
            Self::RequestInvalid => "request_invalid",
            Self::ClockSkew => "clock_skew",
            Self::PowInsufficient => "pow_insufficient",
            Self::NotFound => "not_found",
            Self::MethodNotAllowed => "method_not_allowed",
            Self::Gone => "gone",
            Self::PayloadTooLarge => "payload_too_large",
            Self::UnsupportedMediaType => "unsupported_media_type",
            Self::RateLimited { .. } => "rate_limited",
            Self::Internal => "internal",
            Self::Unavailable => "unavailable",
        }
    }

    pub fn status(self) -> StatusCode {
        match self {
            Self::BadRequest | Self::RequestHeadersMissing => StatusCode::BAD_REQUEST,
            Self::ValidationFailed { .. } => StatusCode::UNPROCESSABLE_ENTITY,
            Self::RequestInvalid | Self::ClockSkew | Self::PowInsufficient => {
                StatusCode::UNAUTHORIZED
            }
            Self::NotFound => StatusCode::NOT_FOUND,
            Self::MethodNotAllowed => StatusCode::METHOD_NOT_ALLOWED,
            Self::Gone => StatusCode::GONE,
            Self::PayloadTooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::UnsupportedMediaType => StatusCode::UNSUPPORTED_MEDIA_TYPE,
            Self::RateLimited { .. } => StatusCode::TOO_MANY_REQUESTS,
            Self::Internal => StatusCode::INTERNAL_SERVER_ERROR,
            Self::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        }
    }

    /// The fixed sentence shown to clients; it never echoes input.
    fn message(self) -> &'static str {
        match self {
            Self::BadRequest => "The request body is malformed.",
            Self::ValidationFailed { .. } => "The request body is invalid.",
            Self::RequestHeadersMissing => "A protocol header is missing or malformed.",
            Self::RequestInvalid => "The request was refused.",
            Self::ClockSkew => "The request timestamp is outside the accepted window.",
            Self::PowInsufficient => "The proof of work is below the required difficulty.",
            Self::NotFound => "There is no such route.",
            Self::MethodNotAllowed => "The route does not accept this method.",
            Self::Gone => "The cursor is older than the feed keeps. Start again without it.",
            Self::PayloadTooLarge => "The request body is too large.",
            Self::UnsupportedMediaType => "The request body must be application/json.",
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
    #[serde(skip_serializing_if = "Option::is_none")]
    details: Option<[FieldDetail; 1]>,
}

#[derive(Serialize)]
struct FieldDetail {
    field: &'static str,
    reason: &'static str,
}

/// Replaces the body of an error response with the contract's error body, keeping its status
/// and headers.
pub(crate) fn render(error: ApiError, request_id: Uuid, response: Response) -> Response {
    let (mut parts, _) = response.into_parts();
    let details = match error {
        ApiError::ValidationFailed { field, reason } => Some([FieldDetail {
            field,
            reason: reason.as_str(),
        }]),
        _ => None,
    };
    let body = ErrorBody {
        error: ErrorDetail {
            code: error.code(),
            message: error.message(),
            request_id: request_id.to_string(),
            details,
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

    const ALL: [ApiError; 14] = [
        ApiError::BadRequest,
        ApiError::ValidationFailed {
            field: "token",
            reason: Reason::TooLong,
        },
        ApiError::RequestHeadersMissing,
        ApiError::RequestInvalid,
        ApiError::ClockSkew,
        ApiError::PowInsufficient,
        ApiError::NotFound,
        ApiError::MethodNotAllowed,
        ApiError::Gone,
        ApiError::PayloadTooLarge,
        ApiError::UnsupportedMediaType,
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
                ("bad_request", 400),
                ("validation_failed", 422),
                ("request_headers_missing", 400),
                ("request_invalid", 401),
                ("clock_skew", 401),
                ("pow_insufficient", 401),
                ("not_found", 404),
                ("method_not_allowed", 405),
                ("gone", 410),
                ("payload_too_large", 413),
                ("unsupported_media_type", 415),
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
            let mut expected = json!({"error": {
                "code": error.code(),
                "message": error.message(),
                "request_id": request_id.to_string(),
            }});
            if matches!(error, ApiError::ValidationFailed { .. }) {
                expected["error"]["details"] = json!([{"field": "token", "reason": "too_long"}]);
            }
            assert_eq!(body, expected);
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

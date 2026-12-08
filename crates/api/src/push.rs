//! `POST /v1/push-tokens` and `/v1/push-tokens/remove`: anonymous registration of a wake target.

use axum::body::Bytes;
use axum::extract::State;
use axum::http::{HeaderMap, StatusCode};
use serde::Deserialize;

use crate::AppState;
use crate::error::{ApiError, Reason};
use crate::request::{invalid, json_body, required};
use crate::store::{PushPlatform, PushProvider, PushToken};

const MAX_TOKEN_BYTES: usize = 512;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    provider: Option<String>,
    token: Option<String>,
    platform: Option<String>,
}

fn parse(headers: &HeaderMap, body: &[u8]) -> Result<PushToken, ApiError> {
    let request: Request = json_body(headers, body)?;
    let provider = match required(request.provider.as_deref(), "provider")? {
        "expo" => PushProvider::Expo,
        "fcm" => PushProvider::Fcm,
        "apns" => PushProvider::Apns,
        _ => return Err(invalid("provider", Reason::InvalidValue)),
    };
    let token = required(request.token.as_deref(), "token")?;
    if token.is_empty() {
        return Err(invalid("token", Reason::TooShort));
    }
    if token.len() > MAX_TOKEN_BYTES {
        return Err(invalid("token", Reason::TooLong));
    }
    if !token.bytes().all(|b| (0x21..=0x7e).contains(&b)) {
        return Err(invalid("token", Reason::InvalidFormat));
    }
    let platform = match request.platform.as_deref() {
        None => None,
        Some("android") => Some(PushPlatform::Android),
        Some("ios") => Some(PushPlatform::Ios),
        Some(_) => return Err(invalid("platform", Reason::InvalidValue)),
    };
    Ok(PushToken {
        provider,
        token: token.to_owned(),
        platform,
    })
}

pub(crate) async fn register(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, ApiError> {
    let token = parse(&headers, &body)?;
    state
        .store()
        .register_push_token(&token, state.now())
        .await
        .map_err(|_| ApiError::Unavailable)?;
    Ok(StatusCode::NO_CONTENT)
}

pub(crate) async fn remove(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, ApiError> {
    let token = parse(&headers, &body)?;
    state
        .store()
        .remove_push_token(&token)
        .await
        .map_err(|_| ApiError::Unavailable)?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use axum::http::{HeaderValue, header};

    use super::*;

    fn parse_json(body: &str) -> Result<PushToken, ApiError> {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/json"),
        );
        parse(&headers, body.as_bytes())
    }

    #[test]
    fn accepts_each_provider_and_printable_tokens() {
        for provider in ["expo", "fcm", "apns"] {
            let body =
                format!(r#"{{"provider":"{provider}","token":"ExponentPushToken[abc_-123]"}}"#);
            assert!(parse_json(&body).is_ok(), "{provider}");
        }
    }

    #[test]
    fn the_platform_is_optional_and_one_of_two() {
        let body = |platform: &str| format!(r#"{{"provider":"expo","token":"a",{platform}}}"#);
        assert_eq!(
            parse_json(r#"{"provider":"expo","token":"a"}"#)
                .unwrap()
                .platform,
            None
        );
        assert_eq!(
            parse_json(&body(r#""platform":"android""#))
                .unwrap()
                .platform,
            Some(PushPlatform::Android)
        );
        assert_eq!(
            parse_json(&body(r#""platform":"ios""#)).unwrap().platform,
            Some(PushPlatform::Ios)
        );
        for bad in [
            r#""platform":"web""#,
            r#""platform":"""#,
            r#""platform":"iOS""#,
        ] {
            assert_eq!(
                parse_json(&body(bad)).err(),
                Some(invalid("platform", Reason::InvalidValue)),
                "{bad}"
            );
        }
        assert_eq!(
            parse_json(&body(r#""platform":1"#)).err(),
            Some(ApiError::BadRequest)
        );
    }
    #[test]
    fn refuses_what_the_contract_refuses() {
        let long = "a".repeat(513);
        let cases = [
            (
                r#"{"token":"abc"}"#.to_owned(),
                invalid("provider", Reason::Required),
            ),
            (
                r#"{"provider":"web","token":"abc"}"#.to_owned(),
                invalid("provider", Reason::InvalidValue),
            ),
            (
                r#"{"provider":"expo"}"#.to_owned(),
                invalid("token", Reason::Required),
            ),
            (
                r#"{"provider":"expo","token":""}"#.to_owned(),
                invalid("token", Reason::TooShort),
            ),
            (
                format!(r#"{{"provider":"expo","token":"{long}"}}"#),
                invalid("token", Reason::TooLong),
            ),
            (
                r#"{"provider":"expo","token":"a b"}"#.to_owned(),
                invalid("token", Reason::InvalidFormat),
            ),
            (
                r#"{"provider":"expo","token":"café"}"#.to_owned(),
                invalid("token", Reason::InvalidFormat),
            ),
        ];
        for (body, error) in cases {
            assert_eq!(parse_json(&body).err(), Some(error), "{body}");
        }
        assert_eq!(
            parse_json(r#"{"provider":"expo","token":"a","extra":1}"#).err(),
            Some(ApiError::BadRequest)
        );
    }
}

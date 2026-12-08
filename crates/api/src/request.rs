//! Parsing and validating what a handler receives: strict JSON bodies, query strings and the
//! field formats the contract fixes. Error details name the field and never echo its value.

use std::str::FromStr;

use alloy_primitives::{Address, U256};
use axum::http::{HeaderMap, header};
use serde::de::DeserializeOwned;

use crate::chain::is_supported;
use crate::error::{ApiError, Reason};

/// Parses a JSON object body: `application/json` only, unknown fields, duplicate keys and
/// trailing data refused.
pub(crate) fn json_body<T: DeserializeOwned>(
    headers: &HeaderMap,
    body: &[u8],
) -> Result<T, ApiError> {
    if body.is_empty() {
        return Err(ApiError::BadRequest);
    }
    let mut types = headers.get_all(header::CONTENT_TYPE).iter();
    let is_json = match (types.next(), types.next()) {
        (Some(value), None) => value.to_str().is_ok_and(|value| {
            let media = value.split(';').next().unwrap_or_default().trim();
            media.eq_ignore_ascii_case("application/json")
        }),
        _ => false,
    };
    if !is_json {
        return Err(ApiError::UnsupportedMediaType);
    }
    serde_json::from_slice(body).map_err(|_| ApiError::BadRequest)
}

/// GET routes take no body.
pub(crate) fn no_body(body: &[u8]) -> Result<(), ApiError> {
    if body.is_empty() {
        Ok(())
    } else {
        Err(ApiError::BadRequest)
    }
}

/// The value of the `since` query parameter, the only one the feed routes take.
pub(crate) fn since_cursor(query: Option<&str>) -> Result<Option<u64>, ApiError> {
    let Some(query) = query.filter(|query| !query.is_empty()) else {
        return Ok(None);
    };
    let mut cursor = None;
    for pair in query.split('&') {
        match pair.split_once('=') {
            Some(("since", value)) if cursor.is_none() => {
                cursor = Some(decimal_u64(value, "since")?);
            }
            _ => return Err(ApiError::BadRequest),
        }
    }
    Ok(cursor)
}

pub(crate) fn invalid(field: &'static str, reason: Reason) -> ApiError {
    ApiError::ValidationFailed { field, reason }
}

pub(crate) fn required<'a>(
    value: Option<&'a str>,
    field: &'static str,
) -> Result<&'a str, ApiError> {
    value.ok_or(invalid(field, Reason::Required))
}

/// A decimal `u64`: digits only, no sign, no leading zeros.
pub(crate) fn decimal_u64(text: &str, field: &'static str) -> Result<u64, ApiError> {
    let canonical = !text.is_empty()
        && text.bytes().all(|b| b.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    if !canonical {
        return Err(invalid(field, Reason::InvalidFormat));
    }
    text.parse().map_err(|_| invalid(field, Reason::OutOfRange))
}

/// A decimal `U256`: digits only, no sign, no leading zeros.
pub(crate) fn decimal_u256(text: &str, field: &'static str) -> Result<U256, ApiError> {
    let canonical = !text.is_empty()
        && text.bytes().all(|b| b.is_ascii_digit())
        && (text == "0" || !text.starts_with('0'));
    if !canonical {
        return Err(invalid(field, Reason::InvalidFormat));
    }
    U256::from_str_radix(text, 10).map_err(|_| invalid(field, Reason::OutOfRange))
}

pub(crate) fn supported_chain(text: &str, field: &'static str) -> Result<u64, ApiError> {
    let chain_id = decimal_u64(text, field)?;
    if is_supported(chain_id) {
        Ok(chain_id)
    } else {
        Err(invalid(field, Reason::InvalidValue))
    }
}

/// `0x` and 40 hex digits. A mixed-case spelling must carry a valid EIP-55 checksum, so a
/// mistyped address is refused instead of silently pointing elsewhere.
pub(crate) fn address(text: &str, field: &'static str) -> Result<Address, ApiError> {
    let digits = text
        .strip_prefix("0x")
        .filter(|digits| digits.len() == 40 && digits.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or(invalid(field, Reason::InvalidFormat))?;
    let mixed = digits
        .bytes()
        .any(|b| b.is_ascii_lowercase() && b.is_ascii_alphabetic())
        && digits.bytes().any(|b| b.is_ascii_uppercase());
    let parsed = if mixed {
        Address::parse_checksummed(text, None).map_err(|_| invalid(field, Reason::InvalidValue))?
    } else {
        Address::from_str(text).map_err(|_| invalid(field, Reason::InvalidFormat))?
    };
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use axum::http::HeaderValue;
    use serde::Deserialize;

    use super::*;

    #[derive(Debug, Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Body {
        #[serde(rename = "a")]
        _a: Option<String>,
    }

    fn json_headers(value: &'static str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(value));
        headers
    }

    #[test]
    fn bodies_are_strict() {
        let ok = json_headers("application/json");
        assert!(json_body::<Body>(&ok, br#"{"a":"x"}"#).is_ok());
        assert!(json_body::<Body>(&json_headers("application/json; charset=utf-8"), b"{}").is_ok());
        for bad in [
            &br#"{"a":"x","a":"y"}"#[..],
            br#"{"b":1}"#,
            br#"{"a":"x"} {}"#,
            br#"{"a":"x"}x"#,
            b"\xef\xbb\xbf{}",
            b"[]",
            b"",
            br#"{"a":1}"#,
        ] {
            assert_eq!(
                json_body::<Body>(&ok, bad).err(),
                Some(ApiError::BadRequest)
            );
        }
        assert_eq!(
            json_body::<Body>(&json_headers("text/plain"), b"{}").err(),
            Some(ApiError::UnsupportedMediaType)
        );
        assert_eq!(
            json_body::<Body>(&HeaderMap::new(), b"{}").err(),
            Some(ApiError::UnsupportedMediaType)
        );
    }

    #[test]
    fn since_accepts_one_canonical_cursor() {
        assert_eq!(since_cursor(None), Ok(None));
        assert_eq!(since_cursor(Some("")), Ok(None));
        assert_eq!(since_cursor(Some("since=0")), Ok(Some(0)));
        assert_eq!(since_cursor(Some("since=1042")), Ok(Some(1042)));
        for bad in [
            "since=1&since=2",
            "since=1&x=2",
            "x=1",
            "since",
            "since=01",
            "since=-1",
            "since=1.0",
        ] {
            assert!(since_cursor(Some(bad)).is_err(), "{bad}");
        }
        assert_eq!(
            since_cursor(Some("since=18446744073709551616")),
            Err(invalid("since", Reason::OutOfRange))
        );
    }

    #[test]
    fn addresses_need_a_valid_checksum_when_mixed_case() {
        let lower = "0x52908400098527886e0f7030069857d2e4169ee7";
        let checksummed = "0x52908400098527886E0F7030069857D2E4169EE7";
        assert!(address(lower, "owner").is_ok());
        assert!(address(checksummed, "owner").is_ok());
        assert!(address(&lower.to_uppercase().replace("0X", "0x"), "owner").is_ok());
        let wrong = checksummed.replace("E0F7", "e0F7");
        assert_eq!(
            address(&wrong, "owner"),
            Err(invalid("owner", Reason::InvalidValue))
        );
        for bad in [
            "",
            "0x",
            "52908400098527886e0f7030069857d2e4169ee7",
            "0x5290",
            "0xzz908400098527886e0f7030069857d2e4169ee7",
        ] {
            assert_eq!(
                address(bad, "owner"),
                Err(invalid("owner", Reason::InvalidFormat))
            );
        }
    }

    #[test]
    fn decimals_are_canonical_and_chains_supported() {
        assert_eq!(decimal_u64("0", "x"), Ok(0));
        assert_eq!(decimal_u64("7", "x"), Ok(7));
        for bad in ["", "00", "01", "+1", "-1", " 1", "1 ", "0x1"] {
            assert_eq!(
                decimal_u64(bad, "x"),
                Err(invalid("x", Reason::InvalidFormat))
            );
        }
        assert_eq!(supported_chain("11155111", "chain_id"), Ok(11_155_111));
        assert_eq!(
            supported_chain("56", "chain_id"),
            Err(invalid("chain_id", Reason::InvalidValue))
        );
    }
}

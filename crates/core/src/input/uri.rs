//! URI pieces shared by the parsers. Deliberately stricter than RFC 3986: anything a
//! legitimate wallet link does not need is an error.

use alloy_primitives::U256;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum QueryError {
    Malformed,
    TooManyParameters,
    PercentEncoding,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum NumberError {
    Malformed,
    Overflow,
}

pub(crate) struct Param<'a> {
    pub(crate) key: &'a str,
    pub(crate) value: String,
}

/// Whitespace and control characters never belong in these URIs; a fragment could carry
/// text a user sees in one app but this parser would otherwise drop.
pub(crate) fn has_forbidden_chars(input: &str) -> bool {
    input
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || c == '#')
}

/// Strips `scheme:` with the scheme matched case-insensitively, as RFC 3986 requires.
pub(crate) fn strip_scheme<'a>(input: &'a str, scheme: &str) -> Option<&'a str> {
    let (found, rest) = input.split_once(':')?;
    found.eq_ignore_ascii_case(scheme).then_some(rest)
}

pub(crate) fn split_query(input: &str) -> (&str, Option<&str>) {
    match input.split_once('?') {
        Some((path, query)) => (path, Some(query)),
        None => (input, None),
    }
}

/// Splits `k=v&k=v`. Keys are matched literally and never decoded; values are
/// percent-decoded and must be valid UTF-8. A raw `=` inside a value is rejected because
/// it usually means a nested URI was not encoded and would otherwise be split silently.
pub(crate) fn parse_query(query: &str, max_params: usize) -> Result<Vec<Param<'_>>, QueryError> {
    if query.split('&').count() > max_params {
        return Err(QueryError::TooManyParameters);
    }
    query
        .split('&')
        .map(|pair| {
            let (key, raw) = pair.split_once('=').ok_or(QueryError::Malformed)?;
            if key.is_empty() || raw.contains('=') || !key.chars().all(is_key_char) {
                return Err(QueryError::Malformed);
            }
            Ok(Param {
                key,
                value: percent_decode(raw)?,
            })
        })
        .collect()
}

fn is_key_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '[' | ']')
}

pub(crate) fn percent_decode(raw: &str) -> Result<String, QueryError> {
    let mut bytes = Vec::with_capacity(raw.len());
    let mut iter = raw.bytes();
    while let Some(byte) = iter.next() {
        if byte == b'%' {
            let high = iter.next().and_then(hex_value);
            let low = iter.next().and_then(hex_value);
            match (high, low) {
                (Some(high), Some(low)) => bytes.push(high << 4 | low),
                _ => return Err(QueryError::PercentEncoding),
            }
        } else {
            bytes.push(byte);
        }
    }
    String::from_utf8(bytes).map_err(|_| QueryError::PercentEncoding)
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

/// Decodes exactly 64 hex digits of either case into `out`.
pub(crate) fn decode_hex_32(hex: &str, out: &mut [u8; 32]) -> bool {
    if hex.len() != 64 {
        return false;
    }
    let (pairs, _) = hex.as_bytes().as_chunks::<2>();
    for (byte, [high, low]) in out.iter_mut().zip(pairs) {
        match (hex_value(*high), hex_value(*low)) {
            (Some(high), Some(low)) => *byte = high << 4 | low,
            _ => return false,
        }
    }
    true
}

/// A chain ID: decimal, no sign, no leading zero, not zero, fits `u64`.
pub(crate) fn parse_chain_id(raw: &str) -> Option<u64> {
    if raw.starts_with('0') {
        return None;
    }
    parse_u64(raw).filter(|id| *id != 0)
}

/// Plain decimal digits only; `str::parse` alone would also accept a leading `+`.
pub(crate) fn parse_u64(raw: &str) -> Option<u64> {
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    raw.parse().ok()
}

/// Accumulates ASCII digits into a `U256`. The caller has already checked they are digits.
pub(crate) fn accumulate_digits(
    acc: U256,
    digits: impl Iterator<Item = u8>,
) -> Result<U256, NumberError> {
    let ten = U256::from(10u8);
    digits.into_iter().try_fold(acc, |acc, digit| {
        let digit = digit.checked_sub(b'0').ok_or(NumberError::Malformed)?;
        acc.checked_mul(ten)
            .and_then(|acc| acc.checked_add(U256::from(digit)))
            .ok_or(NumberError::Overflow)
    })
}

/// A whole number of base units in plain decimal, as used by app links.
pub(crate) fn parse_base_units(raw: &str) -> Result<U256, NumberError> {
    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(NumberError::Malformed);
    }
    accumulate_digits(U256::ZERO, raw.bytes())
}

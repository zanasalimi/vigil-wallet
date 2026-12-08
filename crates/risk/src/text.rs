//! Text helpers. Token symbols come from untrusted contracts, so they are reduced to a safe
//! subset before they reach a sentence.

use alloy_primitives::{Address, U256};

use crate::facts::Facts;

const MAX_SYMBOL_LEN: usize = 12;
const MAX_DOMAIN_LEN: usize = 253;

/// Decimal rendering of `value / 10^decimals` without floating point; trailing zeros and a
/// bare decimal point are dropped.
pub(crate) fn format_units(value: U256, decimals: u8) -> String {
    let digits = value.to_string();
    let scale = usize::from(decimals);
    if scale == 0 {
        return digits;
    }
    let padded = if digits.len() <= scale {
        format!("{}{digits}", "0".repeat(scale + 1 - digits.len()))
    } else {
        digits
    };
    let (whole, frac) = padded
        .split_at_checked(padded.len() - scale)
        .unwrap_or((&padded, ""));
    let frac = frac.trim_end_matches('0');
    if frac.is_empty() {
        whole.to_owned()
    } else {
        format!("{whole}.{frac}")
    }
}

fn sanitize_symbol(raw: &str) -> Option<String> {
    let clean: String = raw
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(MAX_SYMBOL_LEN)
        .collect();
    if clean.is_empty() { None } else { Some(clean) }
}

pub(crate) fn address(addr: &Address) -> String {
    addr.to_checksum(None)
}

/// Name of a token for a sentence: its symbol, or its address when no usable symbol is known.
pub(crate) fn token_name(token: &Address, facts: &Facts) -> String {
    facts
        .get(token)
        .and_then(|f| f.token.as_ref())
        .and_then(|t| sanitize_symbol(&t.symbol))
        .unwrap_or_else(|| format!("the token at {}", address(token)))
}

pub(crate) fn token_amount(amount: U256, token: &Address, facts: &Facts) -> String {
    match facts
        .get(token)
        .and_then(|f| f.token.as_ref())
        .and_then(|t| sanitize_symbol(&t.symbol).map(|s| (s, t.decimals)))
    {
        Some((symbol, decimals)) => format!("{} {symbol}", format_units(amount, decimals)),
        None => format!("{amount} units of the token at {}", address(token)),
    }
}

/// A domain from the requesting site, reduced to printable ASCII so it cannot smuggle
/// direction-control or look-alike characters into a sentence.
pub(crate) fn domain(raw: &str) -> String {
    raw.chars()
        .take(MAX_DOMAIN_LEN)
        .map(|c| if c.is_ascii_graphic() { c } else { '?' })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_units_without_floats() {
        let cases: &[(&str, u8, &str)] = &[
            ("0", 18, "0"),
            ("1", 18, "0.000000000000000001"),
            ("1500000", 6, "1.5"),
            ("1000000", 6, "1"),
            ("123", 0, "123"),
            ("1000000000000000000", 18, "1"),
            ("12345678901234567890123", 18, "12345.678901234567890123"),
        ];
        for (raw, decimals, want) in cases {
            let value = U256::from_str_radix(raw, 10).unwrap();
            assert_eq!(
                format_units(value, *decimals),
                *want,
                "{raw} / 10^{decimals}"
            );
        }
    }

    #[test]
    fn formats_max_uint() {
        assert_eq!(
            format_units(U256::MAX, 0),
            "115792089237316195423570985008687907853269984665640564039457584007913129639935"
        );
    }

    #[test]
    fn symbols_are_reduced_to_ascii_alphanumerics_and_capped() {
        assert_eq!(
            sanitize_symbol("US\u{202e}DC https://x.io").as_deref(),
            Some("USDChttpsxio")
        );
        assert_eq!(
            sanitize_symbol("ABCDEFGHIJKLMNOP").as_deref(),
            Some("ABCDEFGHIJKL")
        );
        assert_eq!(sanitize_symbol("!!!"), None);
        assert_eq!(sanitize_symbol(""), None);
    }

    #[test]
    fn domains_lose_non_ascii_and_are_capped() {
        assert_eq!(domain("exa\u{202e}mple.com"), "exa?mple.com");
        assert_eq!(domain("\u{440}\u{430}ypal.com"), "??ypal.com");
        assert_eq!(domain(&"a".repeat(400)).len(), 253);
    }
}

//! Decimal text to scaled integers. The price source's JSON numbers are read as text and
//! converted here, so no price or percentage ever passes through a float.

use alloy_primitives::U256;

/// Digits of a number beyond what fits U256 are refused rather than rounded.
const MAX_DIGITS: usize = 77;

/// Parses `[-]digits[.digits][e[+-]digits]` as `value × 10^decimals`, rounded toward zero.
/// Returns the sign and the magnitude, or `None` for anything else or for a magnitude that
/// does not fit 256 bits.
pub(crate) fn parse_scaled(text: &str, decimals: u32) -> Option<(bool, U256)> {
    let (negative, rest) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text),
    };
    let (number, exponent) = match rest.split_once(['e', 'E']) {
        Some((number, exponent)) => (number, parse_exponent(exponent)?),
        None => (rest, 0),
    };
    let (whole, fraction) = number.split_once('.').unwrap_or((number, ""));
    if whole.is_empty()
        || !whole
            .bytes()
            .chain(fraction.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    // A bare `1.` or `.5` is not JSON, and a source sending one is not trusted.
    if number.contains('.') && fraction.is_empty() {
        return None;
    }
    let digits: String = whole.chars().chain(fraction.chars()).collect();
    let digits = digits.trim_start_matches('0');
    if digits.len() > MAX_DIGITS {
        return None;
    }
    let mantissa = if digits.is_empty() {
        U256::ZERO
    } else {
        U256::from_str_radix(digits, 10).ok()?
    };
    let shift = i64::from(decimals)
        .checked_add(exponent)?
        .checked_sub(i64::try_from(fraction.len()).ok()?)?;
    let magnitude = if shift >= 0 {
        mantissa.checked_mul(pow10(u32::try_from(shift).ok()?)?)?
    } else if shift.unsigned_abs() > 77 {
        U256::ZERO
    } else {
        mantissa / pow10(u32::try_from(-shift).ok()?)?
    };
    Some((negative && !magnitude.is_zero(), magnitude))
}

fn parse_exponent(text: &str) -> Option<i64> {
    let (negative, digits) = match text.strip_prefix('-') {
        Some(rest) => (true, rest),
        None => (false, text.strip_prefix('+').unwrap_or(text)),
    };
    if digits.is_empty() || digits.len() > 4 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let value: i64 = digits.parse().ok()?;
    Some(if negative { -value } else { value })
}

fn pow10(exponent: u32) -> Option<U256> {
    U256::from(10).checked_pow(U256::from(exponent))
}

/// USD per whole token, times 10^18, from a non-negative decimal.
pub(crate) fn usd_e18(text: &str) -> Option<U256> {
    match parse_scaled(text, 18)? {
        (false, value) => Some(value),
        (true, _) => None,
    }
}

/// The price 24 hours earlier, from today's price and the percentage change since then:
/// `price × 100 / (100 + change)`, rounded down.
pub(crate) fn price_24h_ago(price_e18: U256, change_percent: &str) -> Option<U256> {
    const HUNDRED_E8: u64 = 10_000_000_000;
    let (negative, change) = parse_scaled(change_percent, 8)?;
    let hundred = U256::from(HUNDRED_E8);
    let divisor = if negative {
        hundred.checked_sub(change)?
    } else {
        hundred.checked_add(change)?
    };
    if divisor.is_zero() {
        return None;
    }
    Some(price_e18.checked_mul(hundred)? / divisor)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn e18(text: &str) -> Option<String> {
        usd_e18(text).map(|value| value.to_string())
    }

    #[test]
    fn plain_and_fractional_numbers_scale_exactly() {
        assert_eq!(e18("1").as_deref(), Some("1000000000000000000"));
        assert_eq!(e18("3686.1").as_deref(), Some("3686100000000000000000"));
        assert_eq!(e18("0.99987").as_deref(), Some("999870000000000000"));
        assert_eq!(e18("0").as_deref(), Some("0"));
        assert_eq!(e18("0.000000000000000001").as_deref(), Some("1"));
    }

    #[test]
    fn precision_beyond_18_places_rounds_down() {
        assert_eq!(e18("0.0000000000000000019").as_deref(), Some("1"));
        assert_eq!(e18("0.0000000000000000009").as_deref(), Some("0"));
    }

    #[test]
    fn exponent_notation_is_read_as_text() {
        assert_eq!(e18("1.5e-7").as_deref(), Some("150000000000"));
        assert_eq!(e18("1E3").as_deref(), Some("1000000000000000000000"));
        assert_eq!(e18("2.5e+2").as_deref(), Some("250000000000000000000"));
        assert_eq!(e18("1e-30").as_deref(), Some("0"));
    }

    #[test]
    fn malformed_negative_and_oversized_numbers_are_refused() {
        for bad in [
            "", "-", ".5", "1.", "1..2", "1e", "1e+", "e5", "0x10", " 1", "1 ", "NaN", "inf",
            "1e99999", "-1.5", "1e100",
        ] {
            assert_eq!(usd_e18(bad), None, "{bad}");
        }
        assert_eq!(usd_e18(&"9".repeat(78)), None);
    }

    #[test]
    fn the_previous_price_follows_from_the_change() {
        let price = usd_e18("110").unwrap();
        // +10% today means 100 yesterday.
        assert_eq!(
            price_24h_ago(price, "10").unwrap().to_string(),
            "100000000000000000000"
        );
        // -50% today means 220 yesterday.
        assert_eq!(
            price_24h_ago(price, "-50").unwrap().to_string(),
            "220000000000000000000"
        );
        assert_eq!(price_24h_ago(price, "0").unwrap(), price);
        // A total loss has no previous price to divide by.
        assert_eq!(price_24h_ago(price, "-100"), None);
        assert_eq!(price_24h_ago(price, "-101"), None);
        assert_eq!(price_24h_ago(price, "abc"), None);
    }

    #[test]
    fn negative_zero_is_not_negative() {
        assert_eq!(parse_scaled("-0", 8), Some((false, U256::ZERO)));
    }
}

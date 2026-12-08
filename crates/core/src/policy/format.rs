//! Amount formatting. Integers only: a value is split into whole and fractional digits with
//! string arithmetic, never through a float.

use alloy_primitives::U256;

/// The widest decimals value a token may declare before its amounts are shown raw.
pub(crate) const MAX_DECIMALS: u8 = 36;

/// The true minus sign, so a negative amount cannot be mistaken for a hyphen in a name.
const MINUS: char = '\u{2212}';

/// `1500000` with 6 decimals and symbol `USDC` is `1.5 USDC`. Trailing zeros are dropped and
/// no digit is ever rounded away.
pub(crate) fn units(raw: U256, decimals: u8, symbol: &str) -> Option<String> {
    if decimals > MAX_DECIMALS {
        return None;
    }
    let digits = raw.to_string();
    let decimals = usize::from(decimals);
    let padded = format!("{digits:0>width$}", width = decimals + 1);
    let split = padded.len() - decimals;
    let (whole, fraction) = padded.split_at(split);
    let fraction = fraction.trim_end_matches('0');
    let number = if fraction.is_empty() {
        whole.to_owned()
    } else {
        format!("{whole}.{fraction}")
    };
    Some(format!("{number} {symbol}"))
}

/// Like [`units`] for a balance delta, which is a magnitude and a sign.
pub(crate) fn signed_units(
    negative: bool,
    magnitude: U256,
    decimals: u8,
    symbol: &str,
) -> Option<String> {
    let text = units(magnitude, decimals, symbol)?;
    Some(if negative {
        format!("{MINUS}{text}")
    } else {
        text
    })
}

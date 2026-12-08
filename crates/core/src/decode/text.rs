//! Display helpers shared by the decoders. Amounts stay integers; nothing here uses floats.
use alloy_primitives::{U256, hex};

/// Amounts at or above half of the type's range are indistinguishable from "max" in practice
/// (the remainder is never spendable), so they are shown as unlimited.
pub(crate) fn is_unlimited(value: U256, bits: usize) -> bool {
    value.bit_len() >= bits
}

pub(crate) fn amount_or_unlimited(value: U256, bits: usize) -> String {
    if is_unlimited(value, bits) {
        "an unlimited amount".to_owned()
    } else {
        format!("{value} base units")
    }
}

const RAW_PREVIEW_BYTES: usize = 128;

/// Hex of at most the first 128 bytes plus the total length, so a log line or sheet stays
/// readable. The caller still holds the full bytes.
pub(crate) fn raw_preview(data: &[u8]) -> String {
    let shown = data.get(..RAW_PREVIEW_BYTES).unwrap_or(data);
    let more = data.len().saturating_sub(shown.len());
    if more == 0 {
        format!("0x{}", hex::encode(shown))
    } else {
        format!("0x{} (+{more} more bytes)", hex::encode(shown))
    }
}

/// Makes text safe to show verbatim: characters that can reorder or hide text become visible
/// escapes. Returns the text and whether anything was escaped, or `None` if the text holds
/// control characters that have no business in a readable message.
pub(crate) fn sanitize(input: &str) -> Option<(String, bool)> {
    let mut out = String::with_capacity(input.len());
    let mut escaped = false;
    for ch in input.chars() {
        let code = u32::from(ch);
        match ch {
            '\n' | '\t' | '\r' => out.push(ch),
            _ if ch.is_control() => return None,
            _ if is_invisible_format(code) => {
                escaped = true;
                out.push_str(&format!("\\u{{{code:X}}}"));
            }
            _ => out.push(ch),
        }
    }
    Some((out, escaped))
}

fn is_invisible_format(code: u32) -> bool {
    matches!(code,
        0x00AD | 0x061C | 0x115F | 0x1160 | 0x180E | 0x3164
        | 0x200B..=0x200F | 0x2028..=0x202E | 0x2060..=0x206F
        | 0xFE00..=0xFE0F | 0xFEFF | 0xFFA0 | 0xFFF9..=0xFFFB
        | 0xE0000..=0xE0FFF)
}

/// Deadlines beyond 2^40 seconds (about 35,000 years) are "never" for every practical purpose.
pub(crate) fn is_far_future(timestamp: U256) -> bool {
    timestamp.bit_len() > 40
}

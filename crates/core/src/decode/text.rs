//! Display helpers shared by the decoders. Amounts stay integers; nothing here uses floats.
use alloy_primitives::{Address, U256, hex};

pub(crate) use crate::grants::is_unlimited;

/// Why a broad grant is flagged. Below 2^128 the number is shown as it is, so the warning must
/// not call it unlimited.
pub(crate) fn broad_grant_warning(amount: U256) -> &'static str {
    if is_unlimited(amount) {
        "The amount is effectively unlimited"
    } else {
        "The amount is larger than anyone needs and puts the whole balance at risk"
    }
}

pub(crate) fn amount_or_unlimited(value: U256) -> String {
    if is_unlimited(value) {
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

/// Unicode's Default_Ignorable_Code_Point set, which renders as nothing, plus the line and
/// paragraph separators, the interlinear annotation marks and the blank braille cell, which a
/// reader takes for a space. Written out because the standard library has no such property.
fn is_invisible_format(code: u32) -> bool {
    matches!(code,
        0x00AD | 0x034F | 0x061C | 0x115F..=0x1160 | 0x17B4..=0x17B5 | 0x180B..=0x180F
        | 0x200B..=0x200F | 0x2028..=0x202E | 0x2060..=0x206F | 0x2800 | 0x3164
        | 0xFE00..=0xFE0F | 0xFEFF | 0xFFA0 | 0xFFF0..=0xFFFB
        | 0x1BCA0..=0x1BCA3 | 0x1D173..=0x1D17A | 0xE0000..=0xE0FFF)
}

/// A permit that stays valid longer than this after `now` is a standing offer to an attacker.
pub(crate) const FAR_EXPIRY_SECS: u64 = 2_592_000;

/// True when `timestamp` lies more than 30 days after `now`. Exactly 30 days is not far.
pub(crate) fn is_far_future(timestamp: U256, now: u64) -> bool {
    timestamp > U256::from(now).saturating_add(U256::from(FAR_EXPIRY_SECS))
}

/// Whether `b` is made to pass for `a`: it differs in at most two bytes, or it starts with
/// the same six bytes and ends with the same two, which is what a vanity address grinds for
/// and a glance at the ends accepts.
pub(crate) fn resembles(a: Address, b: Address) -> bool {
    let (a, b) = (a.as_slice(), b.as_slice());
    let differing = a.iter().zip(b).filter(|(x, y)| x != y).count();
    differing > 0 && (differing <= 2 || (a.get(..6) == b.get(..6) && a.get(18..) == b.get(18..)))
}

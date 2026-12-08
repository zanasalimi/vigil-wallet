use super::MAX_INPUT_BYTES;
use super::summary::{ReasonCode, Refusal, Severity, Summary, SummaryKind};
use super::text::sanitize;

/// `eth_sign` signs an arbitrary 32-byte hash, which is indistinguishable from a
/// transaction, so it is refused in every case.
pub fn refuse_eth_sign() -> Refusal {
    Refusal::new(ReasonCode::EthSignUnsupported)
}

/// Hex strings this long are almost always a digest someone wants signed unseen.
const MIN_HEX_SHAPED_CHARS: usize = 16;

/// Decodes a `personal_sign` message. Only readable text is signable; hashes and binary are
/// refused because the user could not tell what they approve.
pub fn decode_personal_message(message: &[u8]) -> Result<Summary, Refusal> {
    if message.len() > MAX_INPUT_BYTES {
        return Err(Refusal::new(ReasonCode::InputTooLarge));
    }
    if message.is_empty() {
        return Err(Refusal::new(ReasonCode::EmptyMessage));
    }
    if message.len() == 32 {
        return Err(Refusal::new(ReasonCode::HashShapedMessage));
    }
    let (shown, escaped) = readable(message)?;
    let mut summary = Summary::new(SummaryKind::PersonalMessage);
    summary.info(format!("Signs this message: {shown}"));
    if escaped {
        summary.flag(
            Severity::Caution,
            ReasonCode::ControlCharacters,
            "The message contains invisible or text-reordering characters, shown here as \\u{...} escapes",
        );
    }
    Ok(summary)
}

/// The text of a message that [`decode_personal_message`] accepts, with invisible and
/// text-reordering characters shown as escapes. This is what the user is shown in full.
pub fn readable_message(message: &[u8]) -> Result<String, Refusal> {
    decode_personal_message(message)?;
    readable(message).map(|(shown, _)| shown)
}

fn readable(message: &[u8]) -> Result<(String, bool), Refusal> {
    let text =
        core::str::from_utf8(message).map_err(|_| Refusal::new(ReasonCode::BinaryMessage))?;
    if is_hex_shaped(text) {
        return Err(Refusal::new(ReasonCode::HashShapedMessage));
    }
    sanitize(text).ok_or_else(|| Refusal::new(ReasonCode::BinaryMessage))
}

fn is_hex_shaped(text: &str) -> bool {
    let trimmed = text.trim();
    let digits = trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
        .unwrap_or(trimmed);
    digits.len() >= MIN_HEX_SHAPED_CHARS && digits.bytes().all(|b| b.is_ascii_hexdigit())
}

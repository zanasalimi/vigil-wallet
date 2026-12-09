#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::cast_possible_truncation,
    reason = "test code asserts by panicking"
)]

use vigil_core::decode::{ReasonCode, Severity, decode_personal_message, refuse_eth_sign};

fn reasons(msg: &[u8]) -> Vec<ReasonCode> {
    decode_personal_message(msg).unwrap_err().reasons
}

#[test]
fn eth_sign_is_always_refused() {
    assert_eq!(
        refuse_eth_sign().reasons,
        vec![ReasonCode::EthSignUnsupported]
    );
}

#[test]
fn readable_text_is_shown() {
    let summary = decode_personal_message(b"Sign in to example.org\nNonce: 8c1f").unwrap();
    assert_eq!(summary.severity(), Severity::Info);
    assert!(
        summary.items[0]
            .text
            .contains("Sign in to example.org\nNonce: 8c1f")
    );
}

#[test]
fn non_ascii_text_is_allowed() {
    assert!(decode_personal_message("Grüße, 世界".as_bytes()).is_ok());
}

#[test]
fn exactly_32_bytes_is_hash_shaped_even_if_printable() {
    assert_eq!(reasons(&[0x41; 32]), vec![ReasonCode::HashShapedMessage]);
    assert_eq!(reasons(&[0xab; 32]), vec![ReasonCode::HashShapedMessage]);
}

#[test]
fn hex_text_is_hash_shaped() {
    let digest = "0x".to_owned() + &"ab".repeat(32);
    assert_eq!(
        reasons(digest.as_bytes()),
        vec![ReasonCode::HashShapedMessage]
    );
    assert_eq!(
        reasons("ab".repeat(40).as_bytes()),
        vec![ReasonCode::HashShapedMessage]
    );
    assert!(decode_personal_message(b"cafe").is_ok());
}

#[test]
fn binary_is_refused() {
    assert_eq!(
        reasons(&[0xff, 0xfe, 0x00, 0x01, 0x02]),
        vec![ReasonCode::BinaryMessage]
    );
    assert_eq!(reasons(b"hello\0world"), vec![ReasonCode::BinaryMessage]);
    assert_eq!(reasons(b"bell\x07"), vec![ReasonCode::BinaryMessage]);
}

#[test]
fn empty_is_refused() {
    assert_eq!(reasons(b""), vec![ReasonCode::EmptyMessage]);
}

#[test]
fn bidi_and_zero_width_characters_are_escaped_and_flagged() {
    let summary = decode_personal_message("pay 1\u{202E}000 now\u{200B}".as_bytes()).unwrap();
    let text = &summary.items[0].text;
    assert!(!text.contains('\u{202E}') && !text.contains('\u{200B}'));
    assert!(text.contains("\\u{202E}") && text.contains("\\u{200B}"));
    assert!(summary.reasons().contains(&ReasonCode::ControlCharacters));
    assert_eq!(summary.severity(), Severity::Caution);
}

// The blank braille cell is not a Default_Ignorable_Code_Point but draws as an empty space.
#[test]
fn the_blank_braille_cell_is_escaped() {
    let summary = decode_personal_message("pay\u{2800}now".as_bytes()).unwrap();
    assert!(summary.items[0].text.contains(r"\u{2800}"));
    assert!(summary.reasons().contains(&ReasonCode::ControlCharacters));
}

#[test]
fn oversized_messages_are_refused() {
    assert_eq!(
        reasons(&vec![b'a'; 200_000]),
        vec![ReasonCode::InputTooLarge]
    );
}

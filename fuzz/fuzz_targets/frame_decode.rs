//! Frames from the other phone: text parts as scanned or pasted, and raw payloads wrapped the
//! way the encoder wraps them, which reaches the field parsers without first having to guess
//! valid base64.
#![no_main]

use base64::Engine as _;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use libfuzzer_sys::fuzz_target;
use vigil_core::pairing::{frame_decode, frame_encode};

/// Number of characters that fit one part after its header.
const ROOM: usize = 691;

fn wrap(payload: &[u8]) -> Vec<String> {
    let text = URL_SAFE_NO_PAD.encode(payload);
    let count = text.len().div_ceil(ROOM).clamp(1, 4);
    let size = text.len().div_ceil(count).max(1);
    text.as_bytes()
        .chunks(size)
        .enumerate()
        .map(|(index, chunk)| {
            format!(
                "vgp1:{}/{count}:{}",
                index + 1,
                String::from_utf8_lossy(chunk)
            )
        })
        .collect()
}

fuzz_target!(|data: &[u8]| {
    let Some((mode, rest)) = data.split_first() else {
        return;
    };
    let parts: Vec<String> = if mode & 1 == 0 {
        rest.split(|byte| *byte == b'\n')
            .map(|part| String::from_utf8_lossy(part).into_owned())
            .collect()
    } else {
        wrap(rest)
    };
    // Anything that decodes must encode again and decode to the same frame.
    if let Ok(frame) = frame_decode(&parts) {
        let again = frame_encode(&frame).expect("a decoded frame encodes");
        assert_eq!(frame_decode(&again), Ok(frame));
    }
});

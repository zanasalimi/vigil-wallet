//! `personal_sign` payloads: decoding refuses or answers, never panics.
#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::decode::decode_personal_message;

fuzz_target!(|data: &[u8]| {
    let _ = decode_personal_message(data);
});

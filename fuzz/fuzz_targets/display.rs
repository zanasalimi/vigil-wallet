//! Dapp-supplied text shown to the user: sanitising never panics and never returns more
//! characters than the limit allows.
#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::input::display::{self, MAX_DISPLAY_CHARS};

fuzz_target!(|data: (&str, u16)| {
    let (input, max_chars) = data;
    let out = display::sanitize(input, usize::from(max_chars));
    assert!(out.text.chars().count() <= usize::from(max_chars).min(MAX_DISPLAY_CHARS));
});

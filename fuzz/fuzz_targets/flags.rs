//! The body of a verified flag feed page.
#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::alerts::{MAX_FLAGS, parse_flags_body};

fuzz_target!(|data: &[u8]| {
    if let Ok(page) = parse_flags_body(data) {
        assert!(page.flags.len() <= MAX_FLAGS);
        assert!(page.flags.windows(2).all(|pair| pair[0].id < pair[1].id));
    }
});

//! Links from other apps: parsing refuses or answers, never panics.
#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::input::deep_link::{self, VerifiedHost};

fuzz_target!(|input: &str| {
    if let Ok(host) = VerifiedHost::new("links.example.org") {
        let _ = deep_link::parse(input, &host);
    }
});

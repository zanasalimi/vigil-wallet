//! EIP-681 payment links from QR codes and the clipboard: parsing refuses or answers, never
//! panics.
#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::input::eip681;

fuzz_target!(|input: &str| {
    let _ = eip681::parse(input);
});

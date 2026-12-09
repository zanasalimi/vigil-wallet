//! WalletConnect pairing links from QR codes and deep links: parsing refuses or answers, never
//! panics.
#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::input::walletconnect;

fuzz_target!(|input: &str| {
    let _ = walletconnect::parse(input);
});

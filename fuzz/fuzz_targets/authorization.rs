//! EIP-7702 authorisations and the transactions that carry them.
#![no_main]

use alloy_primitives::Address;
use libfuzzer_sys::fuzz_target;
use vigil_core::decode::{DecodeContext, decode_authorization, decode_transaction};

fuzz_target!(|data: &[u8]| {
    let context = DecodeContext {
        chain_id: 1,
        now: 1_800_000_000,
        signer: Address::ZERO,
        eip7702_allow_list: &[],
    };
    let _ = decode_authorization(&context, data);
    let _ = decode_transaction(&context, data);
});

//! EIP-712 JSON, Permit, Permit2, Seaport and contract-account messages: decoding and hashing
//! must refuse or answer, never panic, and agree with each other about what is readable.
#![no_main]

use alloy_primitives::Address;
use libfuzzer_sys::fuzz_target;
use vigil_core::decode::{DecodeContext, decode_typed_data, typed_data_digest};

fuzz_target!(|data: &[u8]| {
    let context = DecodeContext {
        chain_id: 1,
        now: 1_800_000_000,
        signer: Address::ZERO,
        eip7702_allow_list: &[],
    };
    let summary = decode_typed_data(&context, data);
    let digest = typed_data_digest(&context, data);
    // A request that can be described can be hashed, so nothing is shown that cannot be signed.
    if summary.is_ok() {
        assert!(digest.is_ok());
    }
});

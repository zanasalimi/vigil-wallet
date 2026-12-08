//! Calldata, including nested multicall: decoding and listing never panic and never recurse
//! without bound.
#![no_main]

use alloy_primitives::Address;
use libfuzzer_sys::fuzz_target;
use vigil_core::decode::{DecodeContext, Summary, SummaryKind, decode_calldata, describe_call};

fuzz_target!(|data: &[u8]| {
    let context = DecodeContext {
        chain_id: 1,
        now: 1_800_000_000,
        signer: Address::ZERO,
        eip7702_allow_list: &[],
    };
    let call = decode_calldata(data);
    let mut summary = Summary::new(SummaryKind::Transaction);
    describe_call(&context, &call, Some(Address::ZERO), &mut summary);
});

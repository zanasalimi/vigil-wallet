#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::decode::{DecodeContext, decode_transaction};

fuzz_target!(|data: &[u8]| {
    let ctx = DecodeContext {
        chain_id: 1,
        now: 1_796_688_000,
        signer: Default::default(),
        eip7702_allow_list: &[],
    };
    let _ = decode_transaction(&ctx, data);
});

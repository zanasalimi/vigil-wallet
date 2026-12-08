#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::decode::{DecodeContext, Summary, SummaryKind, decode_calldata, describe_call};

fuzz_target!(|data: &[u8]| {
    let call = decode_calldata(data);
    let mut summary = Summary {
        kind: SummaryKind::Transaction,
        items: Vec::new(),
    };
    let ctx = DecodeContext::new(1, 1_796_688_000, Default::default());
    describe_call(&ctx, &call, None, &mut summary);
});

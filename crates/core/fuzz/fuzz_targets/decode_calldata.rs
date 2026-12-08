#![no_main]

use libfuzzer_sys::fuzz_target;
use vigil_core::decode::{Summary, SummaryKind, decode_calldata, describe_call};

fuzz_target!(|data: &[u8]| {
    let call = decode_calldata(data);
    let mut summary = Summary {
        kind: SummaryKind::Transaction,
        items: Vec::new(),
    };
    describe_call(&call, None, &mut summary);
});

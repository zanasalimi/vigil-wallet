#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::cast_possible_truncation,
    reason = "test code asserts by panicking"
)]

mod common;

use common::*;
use proptest::prelude::*;
use serde_json::Value;
use vigil_core::decode::{
    DecodeContext, Severity, Summary, SummaryKind, decode_authorization, decode_calldata,
    decode_personal_message, decode_transaction, decode_typed_data, describe_call,
};

fn config() -> ProptestConfig {
    ProptestConfig {
        cases: 512,
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

fn json_value() -> impl Strategy<Value = Value> {
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::from),
        any::<i64>().prop_map(Value::from),
        "[ -~]{0,24}".prop_map(Value::from),
        "0x[0-9a-f]{0,80}".prop_map(Value::from),
    ];
    leaf.prop_recursive(4, 48, 6, |inner| {
        prop_oneof![
            prop::collection::vec(inner.clone(), 0..5).prop_map(Value::from),
            prop::collection::btree_map("[a-zA-Z]{1,10}", inner, 0..5)
                .prop_map(|m| Value::Object(m.into_iter().collect())),
        ]
    })
}

/// Flips, truncates or extends a valid input so the decoder sees near-valid shapes.
fn mutate(mut bytes: Vec<u8>, edits: &[(usize, u8)], cut: usize) -> Vec<u8> {
    for (at, value) in edits {
        if !bytes.is_empty() {
            let i = at % bytes.len();
            bytes[i] = *value;
        }
    }
    bytes.truncate(bytes.len().saturating_sub(cut % 8));
    bytes
}

proptest! {
    #![proptest_config(config())]

    #[test]
    fn calldata_never_panics(data in prop::collection::vec(any::<u8>(), 0..600)) {
        let call = decode_calldata(&data);
        let mut summary = Summary::new(SummaryKind::Transaction);
        describe_call(&ctx(1), &call, None, &mut summary);
        prop_assert!(!summary.items.is_empty());
    }

    #[test]
    fn calldata_with_known_selector_never_panics(
        which in 0usize..8,
        body in prop::collection::vec(any::<u8>(), 0..500),
    ) {
        let sigs = [
            "transfer(address,uint256)",
            "multicall(bytes[])",
            "aggregate3((address,bool,bytes)[])",
            "multiSend(bytes)",
            "permit(address,((address,uint160,uint48,uint48)[],address,uint256),bytes)",
            "transferFrom((address,address,uint160,address)[])",
            "safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)",
            "aggregate3Value((address,bool,uint256,bytes)[])",
        ];
        let data = [selector(sigs[which]).to_vec(), body].concat();
        let call = decode_calldata(&data);
        let mut summary = Summary::new(SummaryKind::Transaction);
        describe_call(&ctx(1), &call, None, &mut summary);
    }

    #[test]
    fn transactions_never_panic(data in prop::collection::vec(any::<u8>(), 0..400)) {
        let _ = decode_transaction(&ctx(1), &data);
        for prefix in [0x01u8, 0x02, 0x04] {
            let _ = decode_transaction(&ctx(1), &[vec![prefix], data.clone()].concat());
        }
    }

    #[test]
    fn mutated_transactions_never_panic(
        edits in prop::collection::vec((any::<usize>(), any::<u8>()), 0..4),
        cut in any::<usize>(),
    ) {
        let base = hex_fixture("eip155_spec_example.hex");
        let _ = decode_transaction(&ctx(1), &mutate(base, &edits, cut));
    }

    #[test]
    fn accepted_transactions_match_the_requested_chain(chain in 1u64..50_000) {
        // Whatever chain the bytes encode, success implies it equals the request.
        let tx = hex_fixture("eip155_spec_example.hex");
        let result = decode_transaction(&ctx(chain), &tx);
        prop_assert_eq!(result.is_ok(), chain == 1);
    }

    #[test]
    fn authorizations_never_panic(data in prop::collection::vec(any::<u8>(), 0..120)) {
        let _ = decode_authorization(&DecodeContext { chain_id: 1, now: 1_796_688_000, signer: alloy_primitives::Address::ZERO, eip7702_allow_list: &[] }, &data);
    }

    #[test]
    fn personal_messages_never_panic_and_never_pass_unreadable_input(
        data in prop::collection::vec(any::<u8>(), 0..300),
    ) {
        if let Ok(summary) = decode_personal_message(&data) {
            prop_assert!(std::str::from_utf8(&data).is_ok());
            prop_assert!(data.len() != 32);
            let shown = &summary.items[0].text;
            prop_assert!(!shown.chars().any(|c| c.is_control() && c != '\n' && c != '\t' && c != '\r'));
        }
    }

    #[test]
    fn arbitrary_text_messages_never_panic(text in any::<String>()) {
        let _ = decode_personal_message(text.as_bytes());
    }

    #[test]
    fn typed_data_arbitrary_json_never_panics(value in json_value()) {
        let _ = decode_typed_data(&ctx(1), value.to_string().as_bytes());
    }

    #[test]
    fn typed_data_arbitrary_bytes_never_panic(data in prop::collection::vec(any::<u8>(), 0..400)) {
        let _ = decode_typed_data(&ctx(1), &data);
    }

    #[test]
    fn typed_data_with_replaced_message_never_panics(message in json_value(), domain in json_value()) {
        for name in ["eip2612_permit.json", "permit2_single.json", "seaport_listing.json", "safe_tx_call.json", "unknown_type.json"] {
            let mut v: Value = serde_json::from_str(&json_fixture(name)).unwrap();
            v["message"] = message.clone();
            let _ = decode_typed_data(&ctx(1), v.to_string().as_bytes());
            let mut v: Value = serde_json::from_str(&json_fixture(name)).unwrap();
            v["domain"] = domain.clone();
            let _ = decode_typed_data(&ctx(1), v.to_string().as_bytes());
        }
    }

    #[test]
    fn typed_data_never_signable_on_another_chain(chain in 2u64..100_000) {
        for name in ["eip2612_permit.json", "permit2_single.json", "seaport_listing.json", "safe_tx_call.json"] {
            let result = decode_typed_data(&ctx(chain), json_fixture(name).as_bytes());
            prop_assert!(result.is_err(), "{name}");
        }
    }

    #[test]
    fn mutated_typed_data_json_never_panics(
        edits in prop::collection::vec((any::<usize>(), any::<u8>()), 0..6),
        cut in any::<usize>(),
    ) {
        let base = json_fixture("permit2_batch.json").into_bytes();
        let _ = decode_typed_data(&ctx(1), &mutate(base, &edits, cut));
    }

    #[test]
    fn unlimited_wording_starts_at_two_pow_128_and_the_caution_at_two_pow_96(shift in 0usize..256) {
        use alloy_primitives::U256;
        let value = U256::ONE << shift;
        let data = call(selector("approve(address,uint256)"), &[word_addr(ROUTER), word_u(value)]);
        let mut summary = Summary::new(SummaryKind::Transaction);
        describe_call(&ctx(1), &decode_calldata(&data), None, &mut summary);
        prop_assert_eq!(texts(&summary).contains("unlimited"), shift >= 128);
        prop_assert_eq!(summary.severity() == Severity::Caution, shift >= 96);
    }
}

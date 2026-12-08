#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "test code asserts by panicking"
)]

//! Properties of the permit decoders and of the typed-data digest.

mod common;

use alloy_primitives::{Address, U256};
use common::*;
use proptest::prelude::*;
use serde_json::{Value, json};
use vigil_core::decode::{ReasonCode, decode_typed_data, typed_data_digest};

fn config() -> ProptestConfig {
    ProptestConfig {
        cases: 256,
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

fn eip2612(spender: Address, value: U256, deadline: U256) -> Value {
    let mut v: Value = serde_json::from_str(&json_fixture("eip2612_permit.json")).unwrap();
    v["message"]["spender"] = json!(spender.to_string());
    v["message"]["value"] = json!(value.to_string());
    v["message"]["deadline"] = json!(deadline.to_string());
    v
}

fn permit2_single(spender: Address, amount: U256, expiration: u64, deadline: U256) -> Value {
    let mut v: Value = serde_json::from_str(&json_fixture("permit2_single.json")).unwrap();
    v["message"]["spender"] = json!(spender.to_string());
    v["message"]["details"]["amount"] = json!(amount.to_string());
    v["message"]["details"]["expiration"] = json!(expiration.to_string());
    v["message"]["sigDeadline"] = json!(deadline.to_string());
    v
}

fn u256() -> impl Strategy<Value = U256> {
    prop::array::uniform32(any::<u8>()).prop_map(U256::from_be_bytes)
}

fn address() -> impl Strategy<Value = Address> {
    prop::array::uniform20(any::<u8>()).prop_map(Address::from)
}

fn reasons_of(v: &Value) -> Vec<ReasonCode> {
    decode_typed_data(&ctx(1), v.to_string().as_bytes())
        .unwrap()
        .reasons()
}

proptest! {
    #![proptest_config(config())]

    #[test]
    fn eip2612_always_names_the_spender_and_flags_by_amount_and_expiry(
        spender in address(),
        value in u256(),
        deadline in 0u64..u64::MAX / 2,
    ) {
        let v = eip2612(spender, value, U256::from(deadline));
        let summary = decode_typed_data(&ctx(1), v.to_string().as_bytes()).unwrap();
        let text = texts(&summary);
        prop_assert!(text.contains(&spender.to_string()));
        let reasons = summary.reasons();
        prop_assert_eq!(
            reasons.contains(&ReasonCode::UnlimitedApproval),
            value.bit_len() >= 256
        );
        prop_assert_eq!(
            reasons.contains(&ReasonCode::FarExpiry),
            deadline > NOW + 2_592_000
        );
        if value.bit_len() < 256 {
            let shown = format!("{value} base units");
            prop_assert!(text.contains(&shown));
        } else {
            prop_assert!(text.contains("an unlimited amount"));
        }
    }

    #[test]
    fn permit2_single_flags_by_amount_and_the_later_of_its_two_expiries(
        spender in address(),
        amount in prop::array::uniform20(any::<u8>()).prop_map(|b| U256::from_be_slice(&b)),
        expiration in 0u64..(1u64 << 48),
        deadline in 0u64..u64::MAX / 2,
    ) {
        let v = permit2_single(spender, amount, expiration, U256::from(deadline));
        let reasons = reasons_of(&v);
        prop_assert_eq!(
            reasons.contains(&ReasonCode::UnlimitedApproval),
            amount.bit_len() >= 160
        );
        let far = expiration > NOW + 2_592_000 || deadline > NOW + 2_592_000;
        prop_assert_eq!(reasons.contains(&ReasonCode::FarExpiry), far);
    }

    #[test]
    fn a_wider_value_than_the_type_allows_is_never_summarised(
        extra in 1u64..1000,
    ) {
        let too_big = (U256::from(1u8) << 160) + U256::from(extra);
        let v = permit2_single(ROUTER, too_big, 1, U256::from(1u8));
        prop_assert!(decode_typed_data(&ctx(1), v.to_string().as_bytes()).is_err());
    }

    #[test]
    fn the_digest_is_deterministic_and_follows_every_value(
        spender in address(),
        value in u256(),
        other in u256(),
    ) {
        let a = eip2612(spender, value, U256::from(10u8));
        let again = typed_data_digest(&ctx(1), a.to_string().as_bytes()).unwrap();
        prop_assert_eq!(again, typed_data_digest(&ctx(1), a.to_string().as_bytes()).unwrap());
        prop_assume!(value != other);
        let b = eip2612(spender, other, U256::from(10u8));
        prop_assert_ne!(again, typed_data_digest(&ctx(1), b.to_string().as_bytes()).unwrap());
    }

    #[test]
    fn the_digest_does_not_depend_on_json_key_order_or_number_spelling(value in 0u64..u64::MAX) {
        let mut a: Value = serde_json::from_str(&json_fixture("eip2612_permit.json")).unwrap();
        a["message"]["value"] = json!(value.to_string());
        let mut b = a.clone();
        b["message"]["value"] = json!(format!("0x{value:x}"));
        let reversed: Value = Value::Object(
            b.as_object().unwrap().iter().rev().map(|(k, v)| (k.clone(), v.clone())).collect(),
        );
        prop_assert_eq!(
            typed_data_digest(&ctx(1), a.to_string().as_bytes()).unwrap(),
            typed_data_digest(&ctx(1), reversed.to_string().as_bytes()).unwrap()
        );
    }

    #[test]
    fn arbitrary_bytes_never_panic_the_digest(bytes in prop::collection::vec(any::<u8>(), 0..512)) {
        let _ = typed_data_digest(&ctx(1), &bytes);
    }
}

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "test code asserts by panicking"
)]

mod common;

use alloy_primitives::{B256, hex, keccak256};
use common::*;
use serde_json::{Value, json};
use vigil_core::decode::{ReasonCode, typed_data_digest};

/// The example from the EIP-712 specification, on chain 1.
fn mail() -> Value {
    json!({
        "types": {
            "EIP712Domain": [
                {"name": "name", "type": "string"},
                {"name": "version", "type": "string"},
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "Person": [
                {"name": "name", "type": "string"},
                {"name": "wallet", "type": "address"}
            ],
            "Mail": [
                {"name": "from", "type": "Person"},
                {"name": "to", "type": "Person"},
                {"name": "contents", "type": "string"}
            ]
        },
        "primaryType": "Mail",
        "domain": {
            "name": "Ether Mail",
            "version": "1",
            "chainId": 1,
            "verifyingContract": "0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC"
        },
        "message": {
            "from": {"name": "Cow", "wallet": "0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826"},
            "to": {"name": "Bob", "wallet": "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB"},
            "contents": "Hello, Bob!"
        }
    })
}

fn digest(chain: u64, v: &Value) -> Result<[u8; 32], Vec<ReasonCode>> {
    typed_data_digest(&ctx(chain), v.to_string().as_bytes()).map_err(|r| r.reasons)
}

#[test]
fn matches_the_eip712_specification_example() {
    let expected =
        hex::decode("be609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2").unwrap();
    assert_eq!(digest(1, &mail()).unwrap().as_slice(), expected.as_slice());
}

#[test]
fn a_domain_without_a_declared_type_hashes_like_the_declared_one() {
    let mut v = json!({
        "types": {
            "EIP712Domain": [
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "Ping": [{"name": "n", "type": "uint8"}]
        },
        "primaryType": "Ping",
        "domain": {"chainId": 1, "verifyingContract": USDC.to_string()},
        "message": {"n": 7}
    });
    let declared = digest(1, &v).unwrap();
    v["types"].as_object_mut().unwrap().remove("EIP712Domain");
    assert_eq!(digest(1, &v).unwrap(), declared);
}

fn word(v: &[u8]) -> Vec<u8> {
    let mut out = vec![0; 32 - v.len()];
    out.extend_from_slice(v);
    out
}

/// Builds the digest by hand for a one-field message, independent of the implementation.
fn by_hand(type_string: &str, encoded_field: &[u8]) -> B256 {
    let domain_type = keccak256("EIP712Domain(uint256 chainId,address verifyingContract)");
    let domain = keccak256([domain_type.as_slice(), &word(&[1]), &word(USDC.as_slice())].concat());
    let message = keccak256([keccak256(type_string).as_slice(), encoded_field].concat());
    keccak256([&[0x19, 0x01][..], domain.as_slice(), message.as_slice()].concat())
}

fn single(ty: &str, value: Value) -> Value {
    json!({
        "types": {
            "EIP712Domain": [
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "Probe": [{"name": "f", "type": ty}]
        },
        "primaryType": "Probe",
        "domain": {"chainId": 1, "verifyingContract": USDC.to_string()},
        "message": {"f": value}
    })
}

#[test]
fn encodes_every_atomic_type_the_way_the_standard_says() {
    let cases: Vec<(&str, Value, Vec<u8>)> = vec![
        ("bool", json!(true), word(&[1])),
        ("uint8", json!("255"), word(&[255])),
        ("uint256", json!("0x0100"), word(&[1, 0])),
        ("int8", json!(-1), vec![0xff; 32]),
        ("int256", json!("-2"), {
            let mut v = vec![0xff; 32];
            v[31] = 0xfe;
            v
        }),
        (
            "address",
            json!(ROUTER.to_string()),
            word(ROUTER.as_slice()),
        ),
        ("bytes2", json!("0xabcd"), {
            let mut v = vec![0xab, 0xcd];
            v.resize(32, 0);
            v
        }),
        ("bytes", json!("0x0102"), keccak256([1, 2]).to_vec()),
        ("string", json!("hi"), keccak256("hi").to_vec()),
        (
            "uint8[]",
            json!([1, 2]),
            keccak256([word(&[1]), word(&[2])].concat()).to_vec(),
        ),
        (
            "uint8[2]",
            json!([1, 2]),
            keccak256([word(&[1]), word(&[2])].concat()).to_vec(),
        ),
    ];
    for (ty, value, encoded) in cases {
        let expected = by_hand(&format!("Probe({ty} f)"), &encoded);
        assert_eq!(
            digest(1, &single(ty, value)).unwrap().as_slice(),
            expected.as_slice(),
            "{ty}"
        );
    }
}

#[test]
fn values_outside_their_type_are_malformed() {
    let bad: Vec<(&str, Value)> = vec![
        ("uint8", json!(256)),
        ("uint8", json!(-1)),
        ("uint8", json!(1.5)),
        ("int8", json!(128)),
        ("int8", json!(-129)),
        ("bool", json!("true")),
        ("bool", json!(1)),
        ("address", json!("0x1234")),
        ("bytes2", json!("0xabcdef")),
        ("bytes2", json!("0xab")),
        ("bytes", json!("abcd")),
        ("string", json!(5)),
        ("uint8[2]", json!([1])),
        ("uint8[]", json!("1")),
    ];
    for (ty, value) in bad {
        assert_eq!(
            digest(1, &single(ty, value.clone())).unwrap_err(),
            vec![ReasonCode::MalformedInput],
            "{ty} {value}"
        );
    }
}

#[test]
fn the_most_negative_int_is_accepted_and_one_past_it_is_not() {
    assert!(digest(1, &single("int8", json!(-128))).is_ok());
    assert!(digest(1, &single("int8", json!(127))).is_ok());
    assert!(digest(1, &single("int8", json!(-129))).is_err());
}

#[test]
fn message_keys_the_schema_does_not_declare_are_refused() {
    let mut v = mail();
    v["message"]["memo"] = json!("not part of what is signed");
    assert_eq!(digest(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
    let mut v = mail();
    v["message"]["from"]["extra"] = json!(1);
    assert_eq!(digest(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
}

#[test]
fn a_missing_message_field_is_refused() {
    let mut v = mail();
    v["message"].as_object_mut().unwrap().remove("contents");
    assert_eq!(digest(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
}

#[test]
fn domain_keys_must_match_the_declared_domain_type_exactly() {
    let mut v = mail();
    v["domain"]["salt"] = json!(format!("0x{}", "00".repeat(32)));
    assert_eq!(
        digest(1, &v).unwrap_err(),
        vec![ReasonCode::DomainUnexpectedField]
    );

    let mut v = mail();
    v["domain"].as_object_mut().unwrap().remove("version");
    assert_eq!(
        digest(1, &v).unwrap_err(),
        vec![ReasonCode::DomainIncomplete]
    );
}

#[test]
fn a_domain_type_with_fields_outside_the_standard_is_refused() {
    let mut v = mail();
    v["types"]["EIP712Domain"]
        .as_array_mut()
        .unwrap()
        .push(json!({"name": "extra", "type": "string"}));
    v["domain"]["extra"] = json!("x");
    assert_eq!(
        digest(1, &v).unwrap_err(),
        vec![ReasonCode::DomainUnexpectedField]
    );

    let mut v = mail();
    v["types"]["EIP712Domain"][2]["type"] = json!("uint8");
    assert_eq!(
        digest(1, &v).unwrap_err(),
        vec![ReasonCode::DomainUnexpectedField]
    );
}

#[test]
fn a_repeated_domain_field_is_refused() {
    let mut v = mail();
    v["types"]["EIP712Domain"]
        .as_array_mut()
        .unwrap()
        .push(json!({"name": "name", "type": "string"}));
    assert_eq!(
        digest(1, &v).unwrap_err(),
        vec![ReasonCode::DomainUnexpectedField]
    );
}

#[test]
fn the_chain_must_be_the_active_one() {
    assert_eq!(
        digest(137, &mail()).unwrap_err(),
        vec![ReasonCode::DomainChainMismatch]
    );
}

#[test]
fn struct_and_atomic_names_cannot_be_confused() {
    let mut v = mail();
    v["types"]["uint256"] = json!([{"name": "x", "type": "string"}]);
    assert_eq!(digest(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);

    let mut v = mail();
    v["types"]["Bad Name"] = json!([{"name": "x", "type": "string"}]);
    assert_eq!(digest(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
}

#[test]
fn an_undeclared_struct_reference_is_refused() {
    let mut v = mail();
    v["types"]["Mail"][0]["type"] = json!("Stranger");
    assert_eq!(digest(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
}

#[test]
fn recursive_types_hash_when_the_data_is_finite() {
    let v = json!({
        "types": {
            "EIP712Domain": [
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "Node": [
                {"name": "v", "type": "uint8"},
                {"name": "children", "type": "Node[]"}
            ]
        },
        "primaryType": "Node",
        "domain": {"chainId": 1, "verifyingContract": USDC.to_string()},
        "message": {"v": 1, "children": [{"v": 2, "children": []}]}
    });
    assert!(digest(1, &v).is_ok());
}

#[test]
fn a_different_message_gives_a_different_digest() {
    let mut other = mail();
    other["message"]["contents"] = json!("Hello, Eve!");
    assert_ne!(digest(1, &mail()).unwrap(), digest(1, &other).unwrap());
}

#[test]
fn the_decoder_refuses_what_it_cannot_hash() {
    use vigil_core::decode::decode_typed_data;
    let mut v = mail();
    v["message"]["memo"] = json!("extra");
    let refusal = decode_typed_data(&ctx(1), v.to_string().as_bytes()).unwrap_err();
    assert_eq!(refusal.reasons, vec![ReasonCode::MalformedInput]);
}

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
use serde_json::{Value, json};
use vigil_core::decode::{ReasonCode, Severity, Summary, decode_typed_data};

fn decode(chain: u64, json: &str) -> Result<Summary, Vec<ReasonCode>> {
    decode_typed_data(&ctx(chain), json.as_bytes()).map_err(|r| r.reasons)
}

fn fixture(name: &str) -> Value {
    serde_json::from_str(&json_fixture(name)).unwrap()
}

fn run(chain: u64, v: &Value) -> Result<Summary, Vec<ReasonCode>> {
    decode(chain, &v.to_string())
}

#[test]
fn eip2612_permit_shows_spender_amount_and_expiry() {
    let summary = decode(1, &json_fixture("eip2612_permit.json")).unwrap();
    let text = texts(&summary);
    assert!(text.contains(&ROUTER.to_string()));
    assert!(text.contains("1000000 base units"));
    assert!(text.contains("1893456000"));
    assert!(text.contains(&USDC.to_string()));
    assert_eq!(summary.severity(), Severity::Info);
}

#[test]
fn eip2612_unlimited_value_and_far_deadline_are_flagged() {
    let mut v = fixture("eip2612_permit.json");
    v["message"]["value"] = json!(format!("0x{}", "ff".repeat(32)));
    v["message"]["deadline"] = json!(format!("0x{}", "ff".repeat(32)));
    let summary = run(1, &v).unwrap();
    let reasons = summary.reasons();
    assert!(
        reasons.contains(&ReasonCode::UnlimitedApproval)
            && reasons.contains(&ReasonCode::FarExpiry)
    );
}

#[test]
fn dai_style_permit_with_allowed_true_is_unlimited() {
    let mut v = fixture("eip2612_permit.json");
    v["types"]["Permit"] = json!([
        {"name": "holder", "type": "address"},
        {"name": "spender", "type": "address"},
        {"name": "nonce", "type": "uint256"},
        {"name": "expiry", "type": "uint256"},
        {"name": "allowed", "type": "bool"}
    ]);
    v["message"] = json!({"holder": VITALIK.to_string(), "spender": ROUTER.to_string(), "nonce": "0", "expiry": "1893456000", "allowed": true});
    let summary = run(1, &v).unwrap();
    assert!(summary.reasons().contains(&ReasonCode::UnlimitedApproval));
}

#[test]
fn domain_chain_must_match_the_request() {
    assert_eq!(
        decode(137, &json_fixture("eip2612_permit.json")).unwrap_err(),
        vec![ReasonCode::DomainChainMismatch]
    );
}

#[test]
fn domain_chain_accepts_hex_and_decimal_strings() {
    let mut v = fixture("eip2612_permit.json");
    v["domain"]["chainId"] = json!("0x1");
    assert!(run(1, &v).is_ok());
    v["domain"]["chainId"] = json!("1");
    assert!(run(1, &v).is_ok());
}

#[test]
fn missing_chain_id_or_verifying_contract_is_refused() {
    for field in ["chainId", "verifyingContract"] {
        let mut v = fixture("eip2612_permit.json");
        v["domain"].as_object_mut().unwrap().remove(field);
        assert_eq!(
            run(1, &v).unwrap_err(),
            vec![ReasonCode::DomainIncomplete],
            "{field}"
        );
    }
}

#[test]
fn domain_type_that_does_not_sign_over_chain_id_is_refused() {
    let mut v = fixture("eip2612_permit.json");
    v["types"]["EIP712Domain"] = json!([
        {"name": "name", "type": "string"},
        {"name": "verifyingContract", "type": "address"}
    ]);
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::DomainIncomplete]);
}

#[test]
fn domain_without_declared_type_is_judged_by_its_keys() {
    let mut v = fixture("eip2612_permit.json");
    v["types"].as_object_mut().unwrap().remove("EIP712Domain");
    assert!(run(1, &v).is_ok());
    v["domain"].as_object_mut().unwrap().remove("chainId");
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::DomainIncomplete]);
}

#[test]
fn garbage_chain_id_is_incomplete_not_a_panic() {
    for bad in [
        json!("abc"),
        json!(1.5),
        json!(-1),
        json!(null),
        json!([1]),
        json!("0x"),
    ] {
        let mut v = fixture("eip2612_permit.json");
        v["domain"]["chainId"] = bad;
        assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::DomainIncomplete]);
    }
}

#[test]
fn permit2_single_shows_token_spender_amount_expiry() {
    let summary = decode(1, &json_fixture("permit2_single.json")).unwrap();
    let text = texts(&summary);
    assert!(text.contains(&USDC.to_string()));
    assert!(text.contains("0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af"));
    assert!(summary.reasons().contains(&ReasonCode::UnlimitedApproval));
    assert!(summary.reasons().contains(&ReasonCode::FarExpiry));
}

#[test]
fn permit2_batch_lists_every_token() {
    let summary = decode(1, &json_fixture("permit2_batch.json")).unwrap();
    let text = texts(&summary);
    assert!(text.contains(&USDC.to_string()) && text.contains(&WETH.to_string()));
    assert!(text.contains("5000000 base units") && text.contains("1000000000000000000 base units"));
    assert_eq!(summary.severity(), Severity::Info);
}

#[test]
fn permit2_look_alike_contract_is_red() {
    let mut v = fixture("permit2_single.json");
    v["domain"]["verifyingContract"] = json!("0x000000000022D473030F116dDEE9F6B43aC78BA4");
    let summary = run(1, &v).unwrap();
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::VerifyingContractLookalike)
    );
    assert_eq!(summary.severity(), Severity::Red);
}

#[test]
fn permit2_transfer_with_witness_shows_the_witness() {
    let summary = decode(1, &json_fixture("permit2_transfer_witness.json")).unwrap();
    let text = texts(&summary);
    assert!(text.contains("250000000 base units"));
    assert!(text.contains("witness.recipient"));
    assert!(text.contains("\"swap\""));
    assert!(summary.reasons().contains(&ReasonCode::WitnessPayload));
}

#[test]
fn permit2_permit_transfer_from_without_witness() {
    let mut v = fixture("permit2_transfer_witness.json");
    v["primaryType"] = json!("PermitTransferFrom");
    v["types"]["PermitTransferFrom"] = json!([
        {"name": "permitted", "type": "TokenPermissions"},
        {"name": "spender", "type": "address"},
        {"name": "nonce", "type": "uint256"},
        {"name": "deadline", "type": "uint256"}
    ]);
    v["message"].as_object_mut().unwrap().remove("witness");
    let summary = run(1, &v).unwrap();
    assert!(!summary.reasons().contains(&ReasonCode::WitnessPayload));
    assert!(texts(&summary).contains("pull up to 250000000"));
}

#[test]
fn permit2_batch_transfer_from() {
    let mut v = fixture("permit2_transfer_witness.json");
    v["primaryType"] = json!("PermitBatchTransferFrom");
    v["types"]["PermitBatchTransferFrom"] = json!([
        {"name": "permitted", "type": "TokenPermissions[]"},
        {"name": "spender", "type": "address"},
        {"name": "nonce", "type": "uint256"},
        {"name": "deadline", "type": "uint256"}
    ]);
    v["message"].as_object_mut().unwrap().remove("witness");
    v["message"]["permitted"] = json!([
        {"token": USDC.to_string(), "amount": "1"},
        {"token": WETH.to_string(), "amount": "2"}
    ]);
    let text = texts(&run(1, &v).unwrap());
    assert!(text.contains(&USDC.to_string()) && text.contains(&WETH.to_string()));
}

#[test]
fn permit2_type_with_extra_field_is_not_trusted_as_permit2() {
    let mut v = fixture("permit2_single.json");
    v["types"]["PermitDetails"]
        .as_array_mut()
        .unwrap()
        .push(json!({"name": "extra", "type": "uint256"}));
    v["message"]["details"]["extra"] = json!("1");
    let summary = run(1, &v).unwrap();
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::UnsupportedTypedData)
    );
    assert_eq!(
        summary.refusal_reasons(),
        vec![ReasonCode::UnsupportedTypedData]
    );
}

#[test]
fn seaport_listing_reads_gives_away_for() {
    let summary = decode(1, &json_fixture("seaport_listing.json")).unwrap();
    let text = texts(&summary);
    assert!(text.contains("gives away NFT #1234 of 0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D for 1000000000000000000 wei of native currency"));
    assert!(text.contains("Also pays out: 25000000000000000 wei"));
    // Any marketplace order is a standing offer that anyone can fill later.
    assert_eq!(summary.reasons(), vec![ReasonCode::OffchainOrder]);
    assert_eq!(summary.severity(), Severity::Caution);
}

#[test]
fn seaport_order_that_receives_nothing_is_red() {
    let mut v = fixture("seaport_listing.json");
    v["message"]["consideration"]
        .as_array_mut()
        .unwrap()
        .remove(0);
    let summary = run(1, &v).unwrap();
    assert!(summary.reasons().contains(&ReasonCode::OffchainOrder));
    assert_eq!(summary.severity(), Severity::Red);
    assert!(texts(&summary).contains("for nothing"));
}

#[test]
fn seaport_order_for_zero_wei_is_red() {
    let mut v = fixture("seaport_listing.json");
    v["message"]["consideration"][0]["startAmount"] = json!("0");
    v["message"]["consideration"][0]["endAmount"] = json!("0");
    assert!(
        run(1, &v)
            .unwrap()
            .reasons()
            .contains(&ReasonCode::OffchainOrder)
    );
}

#[test]
fn seaport_offer_of_tokens_for_an_nft_is_a_purchase_and_still_an_order() {
    let mut v = fixture("seaport_listing.json");
    v["message"]["offer"] = json!([{"itemType": "1", "token": USDC.to_string(), "identifierOrCriteria": "0", "startAmount": "100", "endAmount": "100"}]);
    v["message"]["consideration"] = json!([{"itemType": "2", "token": WETH.to_string(), "identifierOrCriteria": "5", "startAmount": "1", "endAmount": "1", "recipient": VITALIK.to_string()}]);
    let summary = run(1, &v).unwrap();
    assert!(texts(&summary).contains("gives away 100 base units of token"));
    assert_eq!(summary.reasons(), vec![ReasonCode::OffchainOrder]);
}

#[test]
fn seaport_look_alike_verifying_contract_is_red() {
    let mut v = fixture("seaport_listing.json");
    v["domain"]["verifyingContract"] = json!("0x0000000000000068F116a894984e2DB1123eB396");
    let summary = run(1, &v).unwrap();
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::VerifyingContractLookalike)
    );
    assert_eq!(summary.severity(), Severity::Red);
}

#[test]
fn safe_call_decodes_inner_calldata() {
    let summary = decode(1, &json_fixture("safe_tx_call.json")).unwrap();
    let text = texts(&summary);
    assert!(text.contains("1000000 base units") && text.contains(&VITALIK.to_string()));
    assert_eq!(summary.severity(), Severity::Info);
}

#[test]
fn safe_delegatecall_is_red_unless_multisend_call_only() {
    let mut v = fixture("safe_tx_call.json");
    v["message"]["operation"] = json!(1);
    let summary = run(1, &v).unwrap();
    assert_eq!(summary.severity(), Severity::Red);
    assert!(summary.reasons().contains(&ReasonCode::SafeDelegatecall));
    assert_eq!(
        summary.refusal_reasons(),
        vec![ReasonCode::SafeDelegatecall]
    );

    for official in [
        "0x40A2aCCbd92BCA938b02010E17A5b8929b49130D",
        "0x9641d764fc13c8B624c04430C7356C1C7C8102e2",
    ] {
        let mut ok = fixture("safe_tx_call.json");
        ok["message"]["operation"] = json!(1);
        ok["message"]["to"] = json!(official);
        let multisend = {
            let mut entry = vec![0u8];
            entry.extend_from_slice(USDC.as_slice());
            entry.extend(word_u(0u64));
            let inner = transfer_data(VITALIK, 1);
            entry.extend(word_u(inner.len()));
            entry.extend(inner);
            let mut out = call(selector("multiSend(bytes)"), &[word_u(32u64)]);
            out.extend(abi_bytes(&entry));
            out
        };
        ok["message"]["data"] = json!(format!("0x{}", alloy_primitives::hex::encode(multisend)));
        let summary = run(1, &ok).unwrap();
        assert!(
            !summary.reasons().contains(&ReasonCode::SafeDelegatecall),
            "{official}"
        );
        assert_eq!(summary.severity(), Severity::Info);
    }
}

#[test]
fn safe_delegatecall_to_a_lookalike_multisend_is_red() {
    let mut v = fixture("safe_tx_call.json");
    v["message"]["operation"] = json!(1);
    v["message"]["to"] = json!("0x40A2aCCbd92BCA938b02010E17A5b8929b49130E");
    assert_eq!(run(1, &v).unwrap().severity(), Severity::Red);
}

#[test]
fn safe_multisend_call_only_with_inner_delegatecall_is_still_red() {
    let mut v = fixture("safe_tx_call.json");
    v["message"]["operation"] = json!(1);
    v["message"]["to"] = json!("0x40A2aCCbd92BCA938b02010E17A5b8929b49130D");
    let mut entry = vec![1u8];
    entry.extend_from_slice(ROUTER.as_slice());
    entry.extend(word_u(0u64));
    entry.extend(word_u(0u64));
    let mut data = call(selector("multiSend(bytes)"), &[word_u(32u64)]);
    data.extend(abi_bytes(&entry));
    v["message"]["data"] = json!(format!("0x{}", alloy_primitives::hex::encode(data)));
    assert!(
        run(1, &v)
            .unwrap()
            .reasons()
            .contains(&ReasonCode::SafeDelegatecall)
    );
}

#[test]
fn safe_admin_calls_are_red() {
    for (signature, words) in [
        ("enableModule(address)", vec![word_addr(ROUTER)]),
        ("setGuard(address)", vec![word_addr(ROUTER)]),
        ("changeThreshold(uint256)", vec![word_u(1u64)]),
    ] {
        let mut v = fixture("safe_tx_call.json");
        v["message"]["to"] = v["domain"]["verifyingContract"].clone();
        let data = call(selector(signature), &words);
        v["message"]["data"] = json!(format!("0x{}", alloy_primitives::hex::encode(data)));
        let summary = run(1, &v).unwrap();
        assert_eq!(summary.severity(), Severity::Red, "{signature}");
        assert!(summary.reasons().contains(&ReasonCode::SafeAdminCall));
    }
}

#[test]
fn safe_without_chain_id_in_domain_is_refused() {
    let mut v = fixture("safe_tx_call.json");
    v["types"]["EIP712Domain"] = json!([{"name": "verifyingContract", "type": "address"}]);
    v["domain"].as_object_mut().unwrap().remove("chainId");
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::DomainIncomplete]);
}

#[test]
fn safe_operation_out_of_range_is_malformed() {
    let mut v = fixture("safe_tx_call.json");
    v["message"]["operation"] = json!(2);
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
}

#[test]
fn unknown_types_are_decoded_generically_and_marked_unsupported() {
    let summary = decode(1, &json_fixture("unknown_type.json")).unwrap();
    let text = texts(&summary);
    assert!(text.contains("Mail.from.name: \"Cow\""));
    assert!(text.contains("Mail.to[0].wallet: 0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB"));
    assert!(text.contains("Mail.contents: \"Hello, Bob!\""));
    assert_eq!(summary.severity(), Severity::Red);
    assert_eq!(
        summary.refusal_reasons(),
        vec![ReasonCode::UnsupportedTypedData]
    );
}

#[test]
fn generic_decoding_escapes_hidden_characters_in_strings() {
    let mut v = fixture("unknown_type.json");
    v["message"]["contents"] = json!("pay\u{202E}1");
    let text = texts(&run(1, &v).unwrap());
    assert!(text.contains("\\u{202E}") && !text.contains('\u{202E}'));
}

#[test]
fn generic_decoding_requires_every_declared_field() {
    let mut v = fixture("unknown_type.json");
    v["message"].as_object_mut().unwrap().remove("contents");
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
}

#[test]
fn structural_errors_are_malformed() {
    let base = fixture("eip2612_permit.json");
    for key in ["types", "primaryType", "domain", "message"] {
        let mut v = base.clone();
        v.as_object_mut().unwrap().remove(key);
        assert_eq!(
            run(1, &v).unwrap_err(),
            vec![ReasonCode::MalformedInput],
            "{key}"
        );
    }
    let mut v = base.clone();
    v["primaryType"] = json!("Missing");
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
    v["primaryType"] = json!("EIP712Domain");
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
    assert_eq!(
        decode(1, "not json").unwrap_err(),
        vec![ReasonCode::MalformedInput]
    );
    assert_eq!(
        decode(1, "[]").unwrap_err(),
        vec![ReasonCode::MalformedInput]
    );
}

#[test]
fn json_numbers_beyond_u64_are_rejected_rather_than_rounded() {
    let text = json_fixture("eip2612_permit.json")
        .replace("\"1000000\"", "123456789012345678901234567890");
    assert_eq!(
        decode(1, &text).unwrap_err(),
        vec![ReasonCode::MalformedInput]
    );
}

#[test]
fn oversized_json_is_refused() {
    let big = format!("{{\"pad\": \"{}\"}}", "a".repeat(200_000));
    assert_eq!(
        decode(1, &big).unwrap_err(),
        vec![ReasonCode::InputTooLarge]
    );
}

#[test]
fn deeply_nested_struct_arrays_are_bounded() {
    let mut v = fixture("unknown_type.json");
    v["types"]["Node"] = json!([{"name": "next", "type": "Node[]"}]);
    v["types"]["Mail"] = json!([{"name": "root", "type": "Node"}]);
    let mut nested = json!({"next": []});
    for _ in 0..40 {
        nested = json!({"next": [nested]});
    }
    v["message"] = json!({"root": nested});
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::InputTooLarge]);
}

fn seaport_paying(item_type: &str, token: &str, start: &str, end: &str) -> Value {
    let mut v = fixture("seaport_listing.json");
    v["message"]["consideration"] = json!([{
        "itemType": item_type,
        "token": token,
        "identifierOrCriteria": "0",
        "startAmount": start,
        "endAmount": end,
        "recipient": VITALIK.to_string()
    }]);
    v
}

fn near_zero(v: &Value) -> bool {
    run(1, v)
        .unwrap()
        .reasons()
        .contains(&ReasonCode::NearZeroConsideration)
}

#[test]
fn seaport_listing_for_one_wei_is_blocked() {
    let v = seaport_paying("0", &alloy_primitives::Address::ZERO.to_string(), "1", "1");
    let summary = run(1, &v).unwrap();
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::NearZeroConsideration)
    );
    assert!(ReasonCode::NearZeroConsideration.level().blocks());
    assert_eq!(summary.severity(), Severity::Red);
}

#[test]
fn seaport_near_zero_is_judged_at_the_lowest_price_of_the_auction() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    let decaying = seaport_paying("0", &zero, "1000000000000000000", "1");
    assert!(near_zero(&decaying));
}

#[test]
fn seaport_native_threshold_is_one_microether() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    assert!(near_zero(&seaport_paying(
        "0",
        &zero,
        "1000000000000",
        "1000000000000"
    )));
    assert!(!near_zero(&seaport_paying(
        "0",
        &zero,
        "1000000000001",
        "1000000000001"
    )));
}

#[test]
fn seaport_token_threshold_is_one_thousand_base_units() {
    let usdc = USDC.to_string();
    assert!(near_zero(&seaport_paying("1", &usdc, "1000", "1000")));
    assert!(!near_zero(&seaport_paying("1", &usdc, "1001", "1001")));
}

#[test]
fn seaport_nft_for_nft_is_not_near_zero() {
    let v = seaport_paying("2", &WETH.to_string(), "1", "1");
    assert!(!near_zero(&v));
}

#[test]
fn seaport_payouts_to_others_do_not_count_as_received() {
    let mut v = fixture("seaport_listing.json");
    v["message"]["consideration"][0]["recipient"] = json!(BOB_ADDRESS);
    assert!(near_zero(&v));
}

const BOB_ADDRESS: &str = "0x0000000000000000000000000000000000000B0b";

fn safe_message(bytes: &[u8]) -> Value {
    json!({
        "types": {
            "EIP712Domain": [
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "SafeMessage": [{"name": "message", "type": "bytes"}]
        },
        "primaryType": "SafeMessage",
        "domain": {"chainId": 1, "verifyingContract": VITALIK.to_string()},
        "message": {"message": format!("0x{}", alloy_primitives::hex::encode(bytes))}
    })
}

#[test]
fn a_safe_message_is_shown_as_a_contract_signature() {
    let summary = run(1, &safe_message(b"Sign in to Example")).unwrap();
    let text = texts(&summary);
    assert!(text.contains("Sign in to Example"));
    assert!(text.contains(&VITALIK.to_string()));
    assert_eq!(summary.reasons(), vec![ReasonCode::ContractSignature]);
    assert_eq!(summary.severity(), Severity::Caution);
}

#[test]
fn a_safe_message_that_hides_its_content_is_refused() {
    assert_eq!(
        run(1, &safe_message(&[7; 32])).unwrap_err(),
        vec![ReasonCode::HashShapedMessage]
    );
    assert_eq!(
        run(1, &safe_message(&[0xff, 0xfe, 0x00])).unwrap_err(),
        vec![ReasonCode::BinaryMessage]
    );
}

#[test]
fn a_safe_message_escapes_hidden_characters() {
    let summary = run(1, &safe_message("pay\u{202e}me".as_bytes())).unwrap();
    assert!(summary.reasons().contains(&ReasonCode::ControlCharacters));
}

#[test]
fn a_look_alike_safe_message_type_is_not_trusted() {
    let mut v = safe_message(b"hello");
    v["types"]["SafeMessage"] = json!([
        {"name": "message", "type": "bytes"},
        {"name": "extra", "type": "uint256"}
    ]);
    v["message"]["extra"] = json!(1);
    assert!(
        run(1, &v)
            .unwrap()
            .reasons()
            .contains(&ReasonCode::UnsupportedTypedData)
    );
}

#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::cast_possible_truncation,
    reason = "test code asserts by panicking"
)]

mod common;

use alloy_primitives::U256;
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

// What the user gets back is written only in the witness, and the core knows no witness schema,
// so a request that carries one is shown as unsupported and refused rather than described.
#[test]
fn permit2_transfer_with_witness_is_unsupported() {
    let summary = decode(1, &json_fixture("permit2_transfer_witness.json")).unwrap();
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::UnsupportedTypedData)
    );
    assert_eq!(summary.severity(), Severity::Red);
}

#[test]
fn permit2_batch_transfer_with_witness_is_unsupported() {
    let mut v = fixture("permit2_transfer_witness.json");
    v["primaryType"] = json!("PermitBatchWitnessTransferFrom");
    let types = v["types"].as_object_mut().unwrap();
    let mut shape = types.remove("PermitWitnessTransferFrom").unwrap();
    shape[0]["type"] = json!("TokenPermissions[]");
    types.insert("PermitBatchWitnessTransferFrom".to_owned(), shape);
    v["message"]["permitted"] = json!([{"token": USDC.to_string(), "amount": "1"}]);
    let summary = run(1, &v).unwrap();
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::UnsupportedTypedData)
    );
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
    assert!(
        text.contains(
            "gives away NFT #1234 of 0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D for 1 ETH"
        )
    );
    assert!(text.contains("Also pays out: 0.025 ETH"));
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
    v["message"]["consideration"] = json!([{"itemType": "2", "token": COLLECTION, "identifierOrCriteria": "5", "startAmount": "1", "endAmount": "1", "recipient": VITALIK.to_string()}]);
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
fn a_safe_transaction_is_not_read_until_the_vault_checks_ship() {
    let summary = decode(1, &json_fixture("safe_tx_call.json")).unwrap();
    assert_eq!(
        summary.refusal_reasons(),
        vec![ReasonCode::UnsupportedTypedData]
    );
}

#[test]
fn safe_without_chain_id_in_domain_is_refused() {
    let mut v = fixture("safe_tx_call.json");
    v["types"]["EIP712Domain"] = json!([{"name": "verifyingContract", "type": "address"}]);
    v["domain"].as_object_mut().unwrap().remove("chainId");
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::DomainIncomplete]);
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
    let summary = run(1, &v).unwrap();
    let text = texts(&summary);
    assert!(text.contains("\\u{202E}") && !text.contains('\u{202E}'));
    assert!(summary.reasons().contains(&ReasonCode::ControlCharacters));
}

// The sheet lays a value with a line break out like a list of call arguments, so a signed string
// could draw rows of its own. A break in a string is shown as an escape instead.
#[test]
fn line_breaks_in_a_signed_string_are_shown_as_escapes() {
    let mut v = fixture("unknown_type.json");
    v["message"]["contents"] = json!("Hello\nAmount: 0 ETH\r\nSpender: none");
    let summary = run(1, &v).unwrap();
    for item in &summary.items {
        assert!(!item.text.contains(['\n', '\r']), "{:?}", item.text);
    }
    assert!(
        texts(&summary).contains("Mail.contents: \"Hello\\nAmount: 0 ETH\\r\\nSpender: none\"")
    );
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
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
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

fn pays_nothing(v: &Value) -> bool {
    pays_nothing_on(1, v)
}

fn pays_nothing_on(chain: u64, v: &Value) -> bool {
    run(chain, v)
        .unwrap()
        .reasons()
        .contains(&ReasonCode::OrderNoPayment)
}

#[test]
fn seaport_listing_that_pays_the_offerer_zero_is_blocked() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    let v = seaport_paying("0", &zero, "0", "0");
    let summary = run(1, &v).unwrap();
    assert!(summary.reasons().contains(&ReasonCode::OrderNoPayment));
    assert!(ReasonCode::OrderNoPayment.level().blocks());
    assert_eq!(summary.severity(), Severity::Red);
}

#[test]
fn seaport_listing_for_one_wei_is_blocked_as_dust() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    let v = seaport_paying("0", &zero, "1", "1");
    assert!(pays_nothing(&v));
    assert!(texts(&run(1, &v).unwrap()).contains("0.000000000000000001 ETH"));
}

#[test]
fn seaport_payment_is_dust_below_a_thousandth_of_a_unit_and_not_at_it() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    let milli = "1000000000000000";
    assert!(pays_nothing(&seaport_paying(
        "0",
        &zero,
        "999999999999999",
        "999999999999999"
    )));
    assert!(!pays_nothing(&seaport_paying("0", &zero, milli, milli)));
    // USDC has 6 decimals, so its floor is 1000 base units.
    let usdc = USDC.to_string();
    assert!(pays_nothing(&seaport_paying("1", &usdc, "999", "999")));
    assert!(!pays_nothing(&seaport_paying("1", &usdc, "1000", "1000")));
}

#[test]
fn seaport_price_that_can_fall_by_99_percent_pays_nothing() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    let (hundred, one) = ("100000000000000000000", "1000000000000000000");
    assert!(pays_nothing(&seaport_paying("0", &zero, hundred, one)));
    assert!(!pays_nothing(&seaport_paying(
        "0",
        &zero,
        hundred,
        "1000000000000000001"
    )));
}

// Neither an NFT nor a semi-fungible token is something an offerer can count on selling:
// the attacker can mint a collection of their own and pay with one unit of it.
#[test]
fn seaport_listing_paid_only_in_nfts_pays_nothing() {
    for item_type in ["2", "3", "4", "5"] {
        assert!(
            pays_nothing(&seaport_paying(item_type, &WETH.to_string(), "1", "1")),
            "item type {item_type}"
        );
    }
}

#[test]
fn seaport_price_that_falls_to_zero_pays_nothing() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    assert!(pays_nothing(&seaport_paying("0", &zero, "1000", "0")));
    assert!(pays_nothing(&seaport_paying("0", &zero, "0", "1000")));
    assert!(!pays_nothing(&seaport_paying(
        "0",
        &zero,
        "2000000000000000",
        "1000000000000000"
    )));
}

#[test]
fn seaport_amounts_that_move_are_shown_as_a_range_with_the_worst_case_first() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    let mut v = seaport_paying("0", &zero, "1000", "7");
    v["message"]["offer"][0]["startAmount"] = json!("2");
    v["message"]["offer"][0]["endAmount"] = json!("9");
    v["message"]["startTime"] = json!("100");
    v["message"]["endTime"] = json!("4000000000");
    let summary = run(1, &v).unwrap();
    let text = texts(&summary);
    assert!(
        text.contains("between 0.000000000000000007 ETH and 0.000000000000001 ETH"),
        "{text}"
    );
    assert!(
        text.contains("change in a straight line from unix 100 to unix 4000000000"),
        "{text}"
    );
    let order = summary.typed_data.unwrap().order.unwrap();
    assert_eq!(order.gets[0].amount, Some(U256::from(7u64)));
    assert_eq!(order.gives[0].amount, None);
}

#[test]
fn seaport_offer_that_grows_is_shown_at_its_largest() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    let usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
    let mut v = seaport_paying("0", &zero, "1", "1");
    v["message"]["offer"] = json!([{
        "itemType": "1",
        "token": usdc,
        "identifierOrCriteria": "0",
        "startAmount": "1",
        "endAmount": "5000"
    }]);
    let order = run(1, &v).unwrap().typed_data.unwrap().order.unwrap();
    assert_eq!(order.gives[0].amount, Some(U256::from(5000u64)));
}

#[test]
fn seaport_listing_paid_in_a_listed_token_is_a_payment() {
    let usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
    assert!(!pays_nothing(&seaport_paying(
        "1", usdc, "1000000", "1000000"
    )));
    assert!(pays_nothing(&seaport_paying("1", usdc, "0", "0")));
}

#[test]
fn seaport_listing_paid_only_in_an_unlisted_token_pays_nothing() {
    // The attacker can deploy a token worth nothing and price the order in it.
    assert!(pays_nothing(&seaport_paying(
        "1",
        BOB_ADDRESS,
        "1000",
        "1000"
    )));
    // On a chain where the list has no entry, even a mainnet token is unknown.
    let usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
    let mut optimism = seaport_paying("1", usdc, "1", "1");
    optimism["domain"]["chainId"] = json!("10");
    assert!(pays_nothing_on(10, &optimism));
}

#[test]
fn seaport_listing_with_one_valued_payment_among_unlisted_ones_is_paid() {
    let mut v = seaport_paying("1", BOB_ADDRESS, "5", "5");
    v["message"]["consideration"]
        .as_array_mut()
        .unwrap()
        .push(json!({
            "itemType": "0",
            "token": alloy_primitives::Address::ZERO.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1000000000000000",
            "endAmount": "1000000000000000",
            "recipient": VITALIK.to_string()
        }));
    assert!(!pays_nothing(&v));
}

#[test]
fn seaport_payouts_to_others_are_not_a_payment() {
    let mut v = fixture("seaport_listing.json");
    v["message"]["consideration"][0]["recipient"] = json!(BOB_ADDRESS);
    assert!(pays_nothing(&v));
}

#[test]
fn seaport_order_must_be_the_signers_own() {
    let mut v = fixture("seaport_listing.json");
    v["message"]["offerer"] = json!(BOB_ADDRESS);
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
}

#[test]
fn eip2612_owner_must_be_the_signer() {
    let mut v = fixture("eip2612_permit.json");
    v["message"]["owner"] = json!(BOB_ADDRESS);
    assert_eq!(run(1, &v).unwrap_err(), vec![ReasonCode::MalformedInput]);
}

// Not in the token list, as a real collection is not.
const COLLECTION: &str = "0x00000000000000000000000000000000C011EC71";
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

#[test]
fn duplicate_keys_are_refused_wherever_they_are() {
    let permit = json_fixture("eip2612_permit.json");
    let in_domain = permit.replacen(
        "\"version\": \"2\",",
        "\"version\": \"2\", \"version\": \"3\",",
        1,
    );
    let in_message = permit.replacen(
        "\"nonce\": \"0\",",
        "\"nonce\": \"0\", \"nonce\": \"1\",",
        1,
    );
    for text in [in_domain, in_message] {
        assert_ne!(text, permit);
        assert_eq!(
            decode(1, &text).unwrap_err(),
            vec![ReasonCode::MalformedInput]
        );
    }
}

#[test]
fn json_beyond_the_signing_limits_is_refused() {
    let mut long_string = fixture("eip2612_permit.json");
    long_string["domain"]["name"] = json!("a".repeat(1025));
    assert_eq!(
        run(1, &long_string).unwrap_err(),
        vec![ReasonCode::MalformedInput]
    );

    let mut long_array = fixture("eip2612_permit.json");
    long_array["extra"] = json!(vec![0; 257]);
    assert_eq!(
        run(1, &long_array).unwrap_err(),
        vec![ReasonCode::MalformedInput]
    );

    let mut deep = json!(1);
    for _ in 0..20 {
        deep = json!([deep]);
    }
    let mut nested = fixture("eip2612_permit.json");
    nested["extra"] = deep;
    assert_eq!(
        run(1, &nested).unwrap_err(),
        vec![ReasonCode::MalformedInput]
    );

    let boundary = fixture("eip2612_permit.json");
    assert!(run(1, &boundary).is_ok());
}

#[test]
fn a_request_over_64_kib_is_too_large() {
    let big = format!("{{\"pad\": \"{}\"}}", "a".repeat(70_000));
    assert_eq!(
        decode(1, &big).unwrap_err(),
        vec![ReasonCode::InputTooLarge]
    );
}

#[test]
fn seaport_listing_paid_in_zero_of_a_token_id_is_blocked() {
    for kind in ["2", "3", "4", "5"] {
        let v = seaport_paying(kind, &WETH.to_string(), "0", "0");
        assert!(pays_nothing(&v), "item type {kind}");
    }
}

#[test]
fn seaport_listing_paid_by_an_amount_that_starts_at_zero_pays_nothing() {
    // A filler who comes at the start time pays the start amount, which is nothing.
    let v = seaport_paying("1", &USDC.to_string(), "0", "5");
    assert!(pays_nothing(&v));
}

#[test]
fn seaport_amounts_the_offerer_gives_are_shown_largest_first() {
    let zero = alloy_primitives::Address::ZERO.to_string();
    let usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
    let mut v = seaport_paying("0", &zero, "1", "1");
    v["message"]["offer"] = json!([{
        "itemType": "1",
        "token": usdc,
        "identifierOrCriteria": "0",
        "startAmount": "2",
        "endAmount": "9"
    }]);
    let text = texts(&run(1, &v).unwrap());
    assert!(
        text.contains("between 9 and 2 base units of token"),
        "{text}"
    );
}

#[test]
fn seaport_bid_for_a_quantity_that_decays_to_zero_is_not_a_purchase() {
    let usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
    let mut v = fixture("seaport_listing.json");
    v["message"]["offer"] = json!([{"itemType": "1", "token": usdc, "identifierOrCriteria": "0", "startAmount": "100", "endAmount": "100"}]);
    v["message"]["consideration"] = json!([{"itemType": "3", "token": COLLECTION, "identifierOrCriteria": "5", "startAmount": "1", "endAmount": "0", "recipient": VITALIK.to_string()}]);
    assert!(pays_nothing(&v));
    v["message"]["consideration"][0]["endAmount"] = json!("1");
    assert!(!pays_nothing(&v));
}

#[test]
fn dai_permit_with_expiry_zero_never_expires() {
    let mut v = fixture("eip2612_permit.json");
    v["types"]["Permit"] = json!([
        {"name": "holder", "type": "address"},
        {"name": "spender", "type": "address"},
        {"name": "nonce", "type": "uint256"},
        {"name": "expiry", "type": "uint256"},
        {"name": "allowed", "type": "bool"}
    ]);
    v["message"] = json!({"holder": VITALIK.to_string(), "spender": ROUTER.to_string(), "nonce": "0", "expiry": "0", "allowed": true});
    let summary = run(1, &v).unwrap();
    assert!(texts(&summary).contains("never expires"));
    assert!(!texts(&summary).contains("unix time 0"));
    let grants = summary.typed_data.unwrap().grants;
    assert_eq!(grants[0].expires_at, Some(u64::MAX));
}

// Amounts from 2^128 are worded as unlimited at every width; 2^128 - 1 is still shown as a
// number, although it is flagged all the same.
#[test]
fn unlimited_starts_at_two_to_the_128_for_every_field_width() {
    let worded = |value: String| {
        let mut v = fixture("eip2612_permit.json");
        v["message"]["value"] = json!(value);
        texts(&run(1, &v).unwrap()).contains("unlimited")
    };
    assert!(worded(format!("0x1{}", "0".repeat(32))));
    assert!(!worded(format!("0x{}", "f".repeat(32))));
}

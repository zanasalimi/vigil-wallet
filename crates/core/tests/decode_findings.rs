#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test code asserts by panicking"
)]

//! Findings the contract assigns to the core: hidden transfers, Delay module changes, swap
//! outputs and contract lookalikes.

mod common;

use alloy_primitives::{Address, address};
use common::*;
use serde_json::json;
use vigil_core::decode::{
    Call, DecodeContext, ReasonCode, Severity, Summary, SummaryKind, decode_calldata,
    decode_typed_data, describe_call, selectors as s,
};

const ALICE: Address = address!("00000000000000000000000000000000000A11cE");
const BAD: Address = address!("00000000000000000000000000000000BaD0C0DE");
const NFT: Address = address!("0000000000000000000000000000000000C01EC7");

fn ctx_for_alice() -> DecodeContext<'static> {
    DecodeContext {
        signer: ALICE,
        ..ctx(1)
    }
}

fn describe(data: &[u8], target: Option<Address>) -> Summary {
    let mut summary = Summary::new(SummaryKind::Transaction);
    describe_call(
        &ctx_for_alice(),
        &decode_calldata(data),
        target,
        &mut summary,
    );
    summary
}

fn nft_transfer(from: Address, to: Address) -> Vec<u8> {
    call(
        s::ERC721_SAFE_TRANSFER_FROM,
        &[word_addr(from), word_addr(to), word_u(1234u64)],
    )
}

// ---- Hidden transfers -------------------------------------------------------------------------

#[test]
fn a_transfer_of_the_signers_nft_inside_a_multicall_is_hidden() {
    let data = uniswap_multicall(&[nft_transfer(ALICE, BAD)]);
    let summary = describe(&data, Some(NFT));
    assert!(summary.reasons().contains(&ReasonCode::HiddenTransfer));
    assert_eq!(summary.severity(), Severity::Red);
}

#[test]
fn the_same_transfer_on_its_own_is_just_a_transfer() {
    let summary = describe(&nft_transfer(ALICE, BAD), Some(NFT));
    assert!(!summary.reasons().contains(&ReasonCode::HiddenTransfer));
}

#[test]
fn nested_transfers_that_stay_with_the_signer_or_are_not_the_signers_are_not_hidden() {
    let other = address!("0000000000000000000000000000000000000B0b");
    for (name, inner) in [
        ("to self", nft_transfer(ALICE, ALICE)),
        ("someone else's", nft_transfer(other, BAD)),
    ] {
        let summary = describe(&uniswap_multicall(&[inner]), Some(NFT));
        assert!(
            !summary.reasons().contains(&ReasonCode::HiddenTransfer),
            "{name}"
        );
    }
}

#[test]
fn every_kind_of_nested_transfer_out_of_the_signer_is_hidden() {
    let erc1155 = call(
        s::ERC1155_SAFE_TRANSFER_FROM,
        &[
            word_addr(ALICE),
            word_addr(BAD),
            word_u(1u64),
            word_u(1u64),
            word_u(160u64),
            abi_bytes(&[]),
        ],
    );
    let transfer_from = call(
        s::TRANSFER_FROM,
        &[word_addr(ALICE), word_addr(BAD), word_u(1u64)],
    );
    for (name, inner) in [("erc1155", erc1155), ("transferFrom", transfer_from)] {
        let summary = describe(&uniswap_multicall(&[inner]), Some(NFT));
        assert!(
            summary.reasons().contains(&ReasonCode::HiddenTransfer),
            "{name}"
        );
    }
}

fn collect_fees(recipient: Address) -> Vec<u8> {
    call(
        s::POSITION_MANAGER_COLLECT,
        &[
            word_u(1234u64),
            word_addr(recipient),
            word_u(u64::MAX),
            word_u(u64::MAX),
        ],
    )
}

#[test]
fn collecting_fees_to_the_signer_is_understood_and_raises_nothing() {
    let summary = describe(&uniswap_multicall(&[collect_fees(ALICE)]), Some(NFT));
    assert_eq!(summary.reasons(), vec![]);
}

#[test]
fn collecting_fees_to_someone_else_inside_a_multicall_is_hidden() {
    let summary = describe(&uniswap_multicall(&[collect_fees(BAD)]), Some(NFT));
    assert_eq!(summary.reasons(), vec![ReasonCode::HiddenTransfer]);
}

// ---- Delay module -------------------------------------------------------------------------------

#[test]
fn delay_configuration_calls_are_red() {
    assert_eq!(selector("setTxCooldown(uint256)"), s::DELAY_SET_TX_COOLDOWN);
    assert_eq!(
        selector("setTxExpiration(uint256)"),
        s::DELAY_SET_TX_EXPIRATION
    );
    for sel in [s::DELAY_SET_TX_COOLDOWN, s::DELAY_SET_TX_EXPIRATION] {
        let data = call(sel, &[word_u(0u64)]);
        assert!(matches!(decode_calldata(&data), Call::DelayConfig { .. }));
        let summary = describe(&data, None);
        assert_eq!(summary.reasons(), vec![ReasonCode::DelayConfigChange]);
        assert_eq!(summary.severity(), Severity::Red);
    }
}

/// The Delay's ownership and wiring setters: whoever controls them controls the lock.
#[test]
fn delay_handover_calls_are_red_and_named() {
    let cases = [
        (
            "transferOwnership(address)",
            s::DELAY_TRANSFER_OWNERSHIP,
            true,
        ),
        ("setTarget(address)", s::DELAY_SET_TARGET, true),
        ("setAvatar(address)", s::DELAY_SET_AVATAR, true),
        ("renounceOwnership()", s::DELAY_RENOUNCE_OWNERSHIP, false),
    ];
    for (signature, sel, takes_address) in cases {
        assert_eq!(selector(signature), sel, "{signature}");
        let args = if takes_address {
            vec![word_addr(BAD)]
        } else {
            vec![]
        };
        let data = call(sel, &args);
        assert!(
            matches!(decode_calldata(&data), Call::DelayAdmin { .. }),
            "{signature}"
        );
        let summary = describe(&data, None);
        assert_eq!(
            summary.reasons(),
            vec![ReasonCode::DelayConfigChange],
            "{signature}"
        );
        assert_eq!(summary.severity(), Severity::Red);
        assert!(
            summary
                .items
                .iter()
                .any(|i| i.text.contains(signature.split('(').next().unwrap_or(""))),
            "{signature}"
        );
    }
}

#[test]
fn queueing_and_the_nonce_setter_are_decoded() {
    assert_eq!(selector("setTxNonce(uint256)"), s::DELAY_SET_TX_NONCE);
    assert!(matches!(
        decode_calldata(&call(s::DELAY_SET_TX_NONCE, &[word_u(4u64)])),
        Call::DelaySetTxNonce { .. }
    ));
    assert_eq!(
        selector("execTransactionFromModule(address,uint256,bytes,uint8)"),
        s::MODULE_EXEC_TRANSACTION
    );
    let data = call(
        s::MODULE_EXEC_TRANSACTION,
        &[
            word_addr(BAD),
            word_u(0u64),
            word_u(128u64),
            word_u(1u64),
            word_u(2u64),
            [0xde, 0xad].iter().copied().chain([0u8; 30]).collect(),
        ],
    );
    assert!(matches!(
        decode_calldata(&data),
        Call::ModuleExec { operation: 1, .. }
    ));
}

#[test]
fn delay_configuration_with_a_malformed_argument_is_unknown_calldata() {
    let data = call(s::DELAY_SET_TX_COOLDOWN, &[]);
    assert!(matches!(decode_calldata(&data), Call::Unknown { .. }));
}

// ---- Swaps ----------------------------------------------------------------------------------------------

fn swap_data(recipient: Address, min_out: u64) -> Vec<u8> {
    call(
        s::SWAP_ROUTER02_EXACT_INPUT_SINGLE,
        &[
            word_addr(WETH),
            word_addr(USDC),
            word_u(3000u64),
            word_addr(recipient),
            word_u(100_000_000_000_000_000u64),
            word_u(min_out),
            word_u(0u64),
        ],
    )
}

#[test]
fn swap_selectors_match_their_signatures() {
    assert_eq!(
        selector("exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))"),
        s::SWAP_ROUTER02_EXACT_INPUT_SINGLE
    );
}

#[test]
fn a_swap_to_the_signer_with_a_minimum_is_plain_information() {
    let summary = describe(&swap_data(ALICE, 1), None);
    assert!(summary.reasons().is_empty());
    assert!(matches!(
        decode_calldata(&swap_data(ALICE, 1)),
        Call::Swap { .. }
    ));
}

#[test]
fn a_swap_with_no_minimum_has_no_slippage_protection() {
    let summary = describe(&swap_data(ALICE, 0), None);
    assert_eq!(summary.reasons(), vec![ReasonCode::NoSlippageProtection]);
    assert_eq!(summary.severity(), Severity::Caution);
}

#[test]
fn a_swap_to_another_address_is_flagged() {
    let summary = describe(&swap_data(BAD, 1), None);
    assert_eq!(summary.reasons(), vec![ReasonCode::RecipientNotSender]);
}

#[test]
fn the_routers_own_sender_marker_means_the_signer() {
    let msg_sender = address!("0000000000000000000000000000000000000001");
    assert!(
        describe(&swap_data(msg_sender, 1), None)
            .reasons()
            .is_empty()
    );
}

#[test]
fn a_swap_inside_a_multicall_is_judged_too() {
    let data = uniswap_multicall(&[swap_data(BAD, 0)]);
    let reasons = describe(&data, None).reasons();
    assert!(reasons.contains(&ReasonCode::RecipientNotSender));
    assert!(reasons.contains(&ReasonCode::NoSlippageProtection));
}

// ---- Lookalike verifying contracts ----------------------------------------------------------------------

fn permit2_single(verifying_contract: &str) -> String {
    let mut v: serde_json::Value =
        serde_json::from_str(&json_fixture("permit2_single.json")).unwrap();
    v["domain"]["verifyingContract"] = json!(verifying_contract);
    v["message"]["details"]["amount"] = json!("100");
    v["message"]["details"]["expiration"] = json!((NOW + 100).to_string());
    v["message"]["sigDeadline"] = json!((NOW + 100).to_string());
    v.to_string()
}

fn decode_typed(json: &str) -> Summary {
    decode_typed_data(&ctx(1), json.as_bytes()).unwrap()
}

#[test]
fn a_verifying_contract_that_imitates_permit2_is_red() {
    // Same first six and last two bytes as Permit2, different in between.
    let summary = decode_typed(&permit2_single(
        "0x000000000022D4FFfFFFffFfFFFFFFfFfFfF8Ba3",
    ));
    assert_eq!(
        summary.reasons(),
        vec![ReasonCode::VerifyingContractLookalike]
    );
    assert_eq!(summary.severity(), Severity::Red);
}

#[test]
fn the_real_contract_and_an_unrelated_one_are_not_lookalikes() {
    let real = decode_typed(&permit2_single(
        "0x000000000022D473030F116dDEE9F6B43aC78BA3",
    ));
    assert!(real.reasons().is_empty());
    let unrelated = decode_typed(&permit2_single(
        "0x1111111111111111111111111111111111111111",
    ));
    assert_eq!(
        unrelated.reasons(),
        vec![ReasonCode::UnknownVerifyingContract]
    );
    assert_eq!(unrelated.severity(), Severity::Caution);
}

#[test]
fn an_address_one_byte_off_is_a_lookalike_too() {
    let reasons = decode_typed(&permit2_single(
        "0x000000000022D473030F116dDEE9F6B43aC78BA4",
    ))
    .reasons();
    assert_eq!(reasons, vec![ReasonCode::VerifyingContractLookalike]);
    // Three bytes off, with a different start and end, is merely unknown.
    let far = decode_typed(&permit2_single(
        "0x111111111122D473030F116dDEE9F6B43aC7AAAA",
    ))
    .reasons();
    assert_eq!(far, vec![ReasonCode::UnknownVerifyingContract]);
}

#[test]
fn matching_only_the_start_or_only_the_end_is_not_a_lookalike() {
    for other in [
        "0x000000000022D4FFfFFFffFfFFFFFFfFfFfFFFFF",
        "0x1111111111111111111111111111111111118Ba3",
    ] {
        let reasons = decode_typed(&permit2_single(other)).reasons();
        assert_eq!(
            reasons,
            vec![ReasonCode::UnknownVerifyingContract],
            "{other}"
        );
    }
}

#[test]
fn a_seaport_lookalike_is_red_too() {
    let mut v: serde_json::Value =
        serde_json::from_str(&json_fixture("seaport_listing.json")).unwrap();
    // Seaport 1.6 is 0x0000000000000068F116a894984e2DB1123eB395.
    v["domain"]["verifyingContract"] = json!("0x000000000000006800000000000000000000B395");
    v["message"]["endTime"] = json!((NOW + 100).to_string());
    let summary = decode_typed(&v.to_string());
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::VerifyingContractLookalike)
    );
    assert!(
        !summary
            .reasons()
            .contains(&ReasonCode::UnknownVerifyingContract)
    );
}

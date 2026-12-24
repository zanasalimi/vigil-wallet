#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! The options for "What were you trying to do?": core-written labels, decoys of other kinds,
//! a shuffled order, and a comparison that never reports the derived option as a plain match.

mod common;
mod policy_support;

use alloy_primitives::{Address, U256, address};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::decode::selectors;
use vigil_core::policy::{
    ChipKind, Intent, IntentChip, IntentResult, PolicyOutcome, Prepared, Pretext, ReasonCode as R,
    SignContext, SignError, SignRequest, intent_for_choice, intent_options, intent_options_with,
};

const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");
const COLLECTION: Address = address!("BC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");

fn options(request: &SignRequest) -> Vec<IntentChip> {
    intent_options(request, ALICE, NOW, &[])
        .unwrap()
        .unwrap()
        .chips
}

fn ids(chips: &[IntentChip]) -> Vec<&str> {
    let mut ids: Vec<&str> = chips.iter().map(|c| c.id.as_str()).collect();
    ids.sort_unstable();
    ids
}

/// The first wrong answer a request is offered. A transaction gets a pretext that can never be
/// a transaction, because a genuine airdrop claim is one.
fn pretext_id(request: &SignRequest) -> &'static str {
    if matches!(request, SignRequest::Transaction { .. }) {
        "decoy_validate"
    } else {
        "decoy_claim"
    }
}

fn derived_label(request: &SignRequest) -> String {
    options(request)
        .into_iter()
        .find(|c| c.kind == ChipKind::Derived)
        .unwrap()
        .label
}

fn approve_to(spender: Address, amount: U256) -> SignRequest {
    let data = common::call(
        common::selector("approve(address,uint256)"),
        &[common::word_addr(spender), common::word_u(amount)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(USDC), 0u64, &data, 90_000, 3_000_000_000u64),
    }
}

fn operator_grant() -> SignRequest {
    let data = common::call(
        common::selector("setApprovalForAll(address,bool)"),
        &[common::word_addr(BOB), common::word_u(1u64)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(COLLECTION),
            0u64,
            &data,
            90_000,
            3_000_000_000u64,
        ),
    }
}

fn permit(domain_name: &str) -> SignRequest {
    let mut v: Value = serde_json::from_str(&common::json_fixture("permit2_single.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN);
    v["domain"]["name"] = json!(domain_name);
    v["message"]["details"]["amount"] = json!("500");
    v["message"]["spender"] = json!(BOB.to_string());
    v["message"]["details"]["token"] = json!(USDC.to_string());
    v["message"]["details"]["expiration"] = json!((NOW + 3600).to_string());
    v["message"]["sigDeadline"] = json!((NOW + 1800).to_string());
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

fn swap(recipient: Address, min_out: u64) -> SignRequest {
    let data = common::call(
        selectors::SWAP_ROUTER02_EXACT_INPUT_SINGLE,
        &[
            common::word_addr(USDC),
            common::word_addr(BOB),
            common::word_u(3000u64),
            common::word_addr(recipient),
            common::word_u(100u64),
            common::word_u(min_out),
            common::word_u(0u64),
        ],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(USDC), 0u64, &data, 200_000, 3_000_000_000u64),
    }
}

fn with_pick(request: &SignRequest, id: &str) -> SignContext {
    let mut ctx = context();
    ctx.intent = Some(intent_for_choice(request, ALICE, NOW, &[], id).unwrap());
    ctx
}

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn erc20_approval(spender: Address, amount: &str) -> Value {
    json!([{
        "standard": "erc20", "token": USDC.to_checksum(None), "spender": spender.to_checksum(None),
        "token_id": null, "amount": amount, "granted": true
    }])
}

// ---- Labels ------------------------------------------------------------------------------

#[test]
fn a_spender_in_the_registry_is_named_and_any_other_is_a_short_address() {
    let named = derived_label(&approve_to(PERMIT2, U256::from(5u8)));
    assert!(named.contains("Permit2"), "{named}");
    assert!(!named.contains("0x000000"), "{named}");
    let unknown = derived_label(&approve_to(BOB, U256::from(5u8)));
    assert!(unknown.contains("0x0000\u{2026}0B0b"), "{unknown}");
    assert!(!unknown.contains("Permit2"), "{unknown}");
}

#[test]
fn a_name_the_dapp_supplies_never_appears() {
    let label = derived_label(&permit("Uniswap Official Rewards"));
    assert!(!label.contains("Uniswap"), "{label}");
    assert!(label.contains("0x0000\u{2026}0B0b"), "{label}");
    assert!(label.contains("USDC"), "{label}");
    // The options are built from the request alone: there is no input a dapp could name.
    let all = options(&permit("Uniswap Official Rewards"));
    assert!(all.iter().all(|c| !c.label.contains("Uniswap")));
}

#[test]
fn labels_come_from_the_calldata_in_whole_listed_units() {
    assert_eq!(
        derived_label(&approve_to(BOB, U256::from(5u8))),
        "Let 0x0000\u{2026}0B0b use 0.000005 USDC"
    );
    assert!(derived_label(&approve_to(BOB, U256::MAX)).ends_with("use all your USDC"));
    assert_eq!(
        derived_label(&native_send(1_000_000_000_000_000_000)),
        "Send 1 ETH to 0x0000\u{2026}0B0b"
    );
    assert_eq!(
        derived_label(&token_send(USDC, 1_500_000)),
        "Send 1.5 USDC to 0x0000\u{2026}0B0b"
    );
}

// ---- Sets --------------------------------------------------------------------------------

#[test]
fn a_grant_always_gets_a_pretext_and_the_sign_in_decoy() {
    for request in [
        approve_to(BOB, U256::from(5u8)),
        operator_grant(),
        permit("Permit2"),
    ] {
        let chips = options(&request);
        let pretext = pretext_id(&request);
        let mut expected_ids = [pretext, "decoy_sign_in", "derived", "not_sure"];
        expected_ids.sort_unstable();
        assert_eq!(ids(&chips), expected_ids);
        let expected = if pretext == "decoy_validate" {
            "Validate or sync your wallet"
        } else {
            "Claim an airdrop"
        };
        let label = |id: &str| chips.iter().find(|c| c.id == id).unwrap().label.clone();
        assert_eq!(label(pretext), expected);
        assert_eq!(label("decoy_sign_in"), "Sign in or verify wallet");
        assert_eq!(label("not_sure"), "Not sure");
    }
}

#[test]
fn every_kind_gets_exactly_the_two_decoys_and_not_sure_last() {
    for request in [native_send(5), token_send(USDC, 5), swap(ALICE, 1)] {
        let chips = options(&request);
        assert_eq!(
            ids(&chips),
            ["decoy_sign_in", "decoy_validate", "derived", "not_sure"]
        );
        assert_eq!(chips.last().map(|c| c.kind), Some(ChipKind::NotSure));
        assert_eq!(
            chips.iter().filter(|c| c.kind == ChipKind::Derived).count(),
            1
        );
        assert_eq!(
            chips.iter().filter(|c| c.kind == ChipKind::Decoy).count(),
            2
        );
    }
}

/// A fixture on mainnet, where the marketplace order and the batch permit name their contracts,
/// signed by the test's own account.
fn typed(name: &str) -> SignRequest {
    let json = common::json_fixture(name).replace(
        "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045",
        &ALICE.to_checksum(None),
    );
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: 1,
        json: json.into_bytes(),
    }
}

fn message() -> SignRequest {
    SignRequest::PersonalMessage {
        signer: SIGNER,
        chain_id: CHAIN,
        message: b"Sign in to Example".to_vec(),
    }
}

fn unknown_call() -> SignRequest {
    let data = common::call(
        common::selector("frobnicate(uint256)"),
        &[common::word_u(7u64)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(BOB), 0u64, &data, 90_000, 3_000_000_000u64),
    }
}

fn deployment() -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, None, 0u64, &[0x60, 0x80], 90_000, 3_000_000_000u64),
    }
}

#[test]
fn requests_with_no_derivable_option_get_a_something_else_option() {
    let cases = [
        (message(), "Something else: sign a message"),
        (
            typed("seaport_listing.json"),
            "Something else: sign a marketplace order",
        ),
        (
            typed("permit2_batch.json"),
            "Something else: approve several tokens at once",
        ),
        (unknown_call(), "Something else: call 0x0000\u{2026}0B0b"),
        (deployment(), "Something else: deploy a contract"),
    ];
    for (request, label) in cases {
        let chips = options(&request);
        // A message may really be a sign-in, so it is never offered that as a wrong answer.
        let second = if matches!(request, SignRequest::PersonalMessage { .. }) {
            "decoy_send"
        } else {
            "decoy_sign_in"
        };
        let mut expected_ids = [pretext_id(&request), second, "derived", "not_sure"];
        expected_ids.sort_unstable();
        assert_eq!(ids(&chips), expected_ids, "{label}");
        assert_eq!(chips.last().map(|c| c.kind), Some(ChipKind::NotSure));
        assert_eq!(derived_label(&request), label);
    }
}

#[test]
fn a_sign_in_message_never_offers_the_sign_in_decoy() {
    let request = message();
    assert!(
        options(&request)
            .iter()
            .all(|chip| chip.id != "decoy_sign_in" && chip.label != "Sign in or verify wallet")
    );
    assert!(intent_for_choice(&request, ALICE, NOW, &[], "decoy_sign_in").is_err());
    // The honest answer works, and the wrong ones still block.
    let p = status(&request, &[], "derived");
    assert_eq!(p.summary.intent_status, Some(IntentResult::Described));
    let p = status(&request, &[], "decoy_send");
    assert_eq!(p.summary.intent_status, Some(IntentResult::Mismatch));
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn requests_that_grant_or_move_value_get_a_pretext_and_the_sign_in_decoy() {
    for request in [
        native_send(5),
        approve_to(BOB, U256::from(5u8)),
        operator_grant(),
        typed("seaport_listing.json"),
        unknown_call(),
    ] {
        let chips = options(&request);
        assert!(chips.iter().any(|c| c.id == pretext_id(&request)));
        assert!(chips.iter().any(|c| c.id == "decoy_sign_in"));
    }
}

#[test]
fn the_something_else_option_is_described_and_never_matched() {
    for request in [message(), typed("seaport_listing.json"), unknown_call()] {
        let p = status(&request, &[], "derived");
        assert_eq!(p.summary.intent_status, Some(IntentResult::Described));
        assert!(!reasons(&p).contains(&R::IntentMismatch));
    }
}

#[test]
fn a_decoy_on_a_something_else_request_still_blocks() {
    let p = status(&message(), &[], "decoy_claim");
    assert_eq!(p.summary.intent_status, Some(IntentResult::Mismatch));
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_choice_the_request_was_not_offered_is_refused() {
    let grant = approve_to(BOB, U256::from(5u8));
    for id in [
        "decoy_swap",
        "decoy_send",
        "",
        "Derived",
        "decoy_claim ",
        "x",
    ] {
        assert!(
            matches!(
                intent_for_choice(&grant, ALICE, NOW, &[], id),
                Err(SignError::Refused { .. })
            ),
            "{id:?}"
        );
    }
    assert_eq!(
        intent_for_choice(&grant, ALICE, NOW, &[], "decoy_sign_in").unwrap(),
        Intent::Decoy(Pretext::SignIn)
    );
}

// ---- Shuffle -----------------------------------------------------------------------------

fn order_with(
    request: &SignRequest,
    fill: &mut dyn FnMut(&mut [u8]) -> Result<(), SignError>,
) -> Vec<String> {
    intent_options_with(request, ALICE, NOW, &[], fill)
        .unwrap()
        .unwrap()
        .chips
        .into_iter()
        .map(|c| c.id)
        .collect()
}

#[test]
fn the_order_comes_from_the_injected_random_source() {
    let request = approve_to(BOB, U256::from(5u8));
    // Always zero: every swap goes to the front, which has a known result.
    let zeros = order_with(&request, &mut |bytes| {
        bytes.fill(0);
        Ok(())
    });
    assert_eq!(
        zeros,
        ["decoy_validate", "decoy_sign_in", "derived", "not_sure"]
    );
    // Each draw picks its own position: nothing moves.
    let mut bound = 3_u64;
    let stay = order_with(&request, &mut |bytes| {
        bound -= 1;
        bytes.copy_from_slice(&bound.to_be_bytes());
        Ok(())
    });
    assert_eq!(
        stay,
        ["derived", "decoy_validate", "decoy_sign_in", "not_sure"]
    );
}

#[test]
fn a_failing_random_source_gives_no_options_rather_than_an_unshuffled_list() {
    let request = approve_to(BOB, U256::from(5u8));
    let result = intent_options_with(&request, ALICE, NOW, &[], &mut |_| Err(SignError::Internal));
    assert_eq!(result, Err(SignError::Internal));
}

#[test]
fn the_system_source_keeps_every_option_and_moves_them() {
    let request = approve_to(BOB, U256::from(5u8));
    let mut orders = std::collections::BTreeSet::new();
    for _ in 0..64 {
        let chips = options(&request);
        assert_eq!(chips.len(), 4);
        assert_eq!(chips.last().map(|c| c.kind), Some(ChipKind::NotSure));
        orders.insert(chips.into_iter().map(|c| c.id).collect::<Vec<_>>());
    }
    assert!(orders.len() > 1, "64 draws never changed the order");
}

// ---- Comparison --------------------------------------------------------------------------

fn status(request: &SignRequest, verdicts: &[vigil_core::policy::Verdict], id: &str) -> Prepared {
    run(request, verdicts, &with_pick(request, id)).unwrap()
}

#[test]
fn the_derived_option_is_acknowledged_when_the_simulation_agrees_and_never_matched() {
    let (request, v) = matching_native(1000);
    let p = status(&request, &[v], "derived");
    assert_eq!(p.summary.intent_status, Some(IntentResult::Acknowledged));
    assert!(!reasons(&p).contains(&R::IntentMismatch));
}

#[test]
fn the_derived_option_is_a_mismatch_when_the_simulation_shows_something_else() {
    let request = native_send(1000);
    let body = body_for(
        &request,
        json!([native_delta("-1000"), erc20_delta(USDC, "-7")]),
    );
    let p = status(&request, &[verdict(&body)], "derived");
    assert_eq!(p.summary.intent_status, Some(IntentResult::Mismatch));
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));

    let grant = approve_to(BOB, U256::from(5u8));
    let mut body = body_for(&grant, json!([]));
    body["approvals"] = erc20_approval(ALICE, "5");
    let p = status(&grant, &[verdict(&body)], "derived");
    assert_eq!(
        p.summary.intent_status,
        Some(IntentResult::Mismatch),
        "the spender in the simulation is not the one in the calldata"
    );
}

#[test]
fn the_derived_option_for_a_grant_is_acknowledged_on_a_matching_simulation() {
    let grant = approve_to(BOB, U256::from(5u8));
    let mut body = body_for(&grant, json!([]));
    body["approvals"] = erc20_approval(BOB, "5");
    let p = status(&grant, &[verdict(&body)], "derived");
    assert_eq!(p.summary.intent_status, Some(IntentResult::Acknowledged));

    let operator = operator_grant();
    let mut body = body_for(&operator, json!([]));
    body["approvals"] = json!([{
        "standard": "erc721_all", "token": COLLECTION.to_checksum(None),
        "spender": BOB.to_checksum(None), "token_id": null, "amount": null, "granted": true
    }]);
    let p = status(&operator, &[verdict(&body)], "derived");
    assert_eq!(p.summary.intent_status, Some(IntentResult::Acknowledged));
}

#[test]
fn a_permit_is_acknowledged_without_a_simulation() {
    let p = status(&permit("Permit2"), &[], "derived");
    assert_eq!(p.summary.intent_status, Some(IntentResult::Acknowledged));
}

#[test]
fn without_a_simulation_the_derived_option_was_not_compared() {
    let p = status(&native_send(1000), &[], "derived");
    assert_eq!(p.summary.intent_status, Some(IntentResult::NotCompared));
}

#[test]
fn every_decoy_is_a_mismatch_and_blocks() {
    let (request, v) = matching_native(1000);
    for id in ["decoy_validate", "decoy_sign_in"] {
        let p = status(&request, std::slice::from_ref(&v), id);
        assert_eq!(
            p.summary.intent_status,
            Some(IntentResult::Mismatch),
            "{id}"
        );
        assert!(reasons(&p).contains(&R::IntentMismatch), "{id}");
        assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }), "{id}");
    }
    for id in ["decoy_claim", "decoy_sign_in"] {
        let p = status(&permit("Permit2"), &[], id);
        assert_eq!(
            p.summary.intent_status,
            Some(IntentResult::Mismatch),
            "{id}"
        );
        assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }), "{id}");
    }
}

#[test]
fn the_pick_is_part_of_what_the_user_confirms() {
    let (request, v) = matching_native(1000);
    let a = status(&request, std::slice::from_ref(&v), "derived");
    let b = status(&request, std::slice::from_ref(&v), "not_sure");
    let c = status(&request, std::slice::from_ref(&v), "decoy_validate");
    assert_ne!(a.confirm_digest, b.confirm_digest);
    assert_ne!(a.confirm_digest, c.confirm_digest);
    assert_ne!(b.confirm_digest, c.confirm_digest);
}

// ---- Not sure ----------------------------------------------------------------------------

#[test]
fn not_sure_on_a_request_that_grants_or_moves_value_needs_the_hold() {
    let cases = [
        (approve_to(BOB, U256::from(5u8)), vec![]),
        (operator_grant(), vec![]),
        (permit("Permit2"), vec![]),
        (swap(ALICE, 1), vec![]),
    ];
    for (request, verdicts) in cases {
        let p = status(&request, &verdicts, "not_sure");
        assert_eq!(p.summary.intent_status, Some(IntentResult::Unsure));
        assert!(reasons(&p).contains(&R::IntentUnsure), "{request:?}");
        assert!(!matches!(p.outcome, PolicyOutcome::Allowed), "{request:?}");
    }
    // A plain send that would be allowed outright needs the hold as soon as the user is unsure.
    let (request, v) = matching_native(1000);
    let sure = status(&request, std::slice::from_ref(&v), "derived");
    let unsure = status(&request, &[v], "not_sure");
    assert!(matches!(unsure.outcome, PolicyOutcome::Caution { .. }));
    assert!(reasons(&unsure).contains(&R::IntentUnsure));
    assert!(!reasons(&sure).contains(&R::IntentUnsure));
}

// ---- Checks that do not depend on the pick -----------------------------------------------

#[test]
fn the_derived_option_does_not_suppress_checks_that_exist_without_an_intent() {
    let cases: Vec<(SignRequest, Vec<vigil_core::policy::Verdict>, R)> = vec![
        (swap(ALICE, 0), vec![], R::NoSlippageProtection),
        (swap(BOB, 1), vec![], R::RecipientNotSender),
        (approve_to(BOB, U256::MAX), vec![], R::UnlimitedApproval),
        (permit("Permit2"), vec![], R::SpenderUnknown),
    ];
    for (request, verdicts, expected) in cases {
        let without = run(&request, &verdicts, &context()).unwrap();
        assert!(
            reasons(&without).contains(&expected),
            "{expected:?} without a pick"
        );
        for id in ["derived", "not_sure", pretext_id(&request)] {
            let p = status(&request, &verdicts, id);
            assert!(
                reasons(&p).contains(&expected),
                "{expected:?} with {id}: {:?}",
                reasons(&p)
            );
        }
    }
}

#[test]
fn a_spender_from_the_verified_registry_is_named_on_its_own_chain_only() {
    let sepolia_router = address!("3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E");
    let named = derived_label(&approve_to(sepolia_router, U256::from(5_000_000u64)));
    assert_eq!(named, "Let Uniswap use 5 USDC");
    // The mainnet router address means nothing on Sepolia, where it is just an address.
    let mainnet_router = address!("68b3465833fb72A70ecDF485E0e4C7bD8665Fc45");
    let unnamed = derived_label(&approve_to(mainnet_router, U256::from(5_000_000u64)));
    assert!(!unnamed.contains("Uniswap"), "{unnamed}");
    assert!(unnamed.contains("0x68b3\u{2026}Fc45"), "{unnamed}");
}

fn does_and_row(request: &SignRequest) -> (String, String) {
    let options = intent_options(request, ALICE, NOW, &[]).unwrap().unwrap();
    (options.does, options.row)
}

#[test]
fn what_the_request_does_is_written_from_its_bytes() {
    let who = "0x0000\u{2026}0B0b";
    assert_eq!(
        does_and_row(&approve_to(BOB, U256::from(5_000_000u64))),
        (
            format!("It lets {who} spend up to 5 USDC."),
            "Up to 5 USDC".to_owned()
        )
    );
    assert_eq!(
        does_and_row(&approve_to(BOB, U256::MAX)),
        (
            format!("It lets {who} spend all your USDC, now and later."),
            "All your USDC, until you revoke it".to_owned()
        )
    );
    assert_eq!(
        does_and_row(&native_send(1_000_000_000_000_000_000)),
        (
            format!("It sends 1 ETH to {who}."),
            format!("1 ETH to {who}")
        )
    );
    assert_eq!(
        does_and_row(&token_send(USDC, 1_500_000)),
        (
            format!("It sends 1.5 USDC to {who}."),
            format!("1.5 USDC to {who}")
        )
    );
}

#[test]
fn a_swap_names_an_amount_out_only_when_the_bytes_set_a_minimum() {
    let out = "token 0x0000\u{2026}0B0b";
    assert_eq!(
        derived_label(&swap(ALICE, 0)),
        format!("Swap 0.0001 USDC for {out}")
    );
    assert_eq!(
        does_and_row(&swap(ALICE, 0)),
        (
            format!("It swaps 0.0001 USDC for {out}."),
            format!("0.0001 USDC for {out}")
        )
    );
    let about = format!("about 7 base units of {out}");
    assert_eq!(
        does_and_row(&swap(ALICE, 7)),
        (
            format!("It swaps 0.0001 USDC for {about}."),
            format!("0.0001 USDC for {about}")
        )
    );
}

fn operator_grant_to(
    operator: Address,
    collection: Address,
    value: u64,
    approved: u64,
) -> SignRequest {
    let data = common::call(
        common::selector("setApprovalForAll(address,bool)"),
        &[common::word_addr(operator), common::word_u(approved)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(collection),
            value,
            &data,
            90_000,
            3_000_000_000u64,
        ),
    }
}

#[test]
fn an_operator_grant_carries_its_card_from_the_bytes_alone() {
    let router = address!("3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E");
    let p = run(
        &operator_grant_to(router, COLLECTION, 0, 1),
        &[],
        &context(),
    )
    .unwrap();
    let grant = p.summary.operator_grant.unwrap();
    assert_eq!(grant.operator, router);
    assert_eq!(grant.operator_label, "Uniswap");
    assert!(grant.operator_verified);
    assert_eq!(grant.collection, COLLECTION);
    assert_eq!(grant.collection_label, "0xBC4C\u{2026}f13D");
    assert!(grant.all_items && grant.leaves_nothing_now);
    assert_eq!(grant.lasts, "Until you revoke it");

    // An unlisted operator is its short address, and a named collection is its name.
    let p = run(&operator_grant_to(BOB, PERMIT2, 0, 1), &[], &context()).unwrap();
    let grant = p.summary.operator_grant.unwrap();
    assert_eq!(grant.operator_label, "0x0000\u{2026}0B0b");
    assert!(
        !grant.operator_verified,
        "a short address is not a verified name"
    );
    assert_eq!(grant.collection_label, "Permit2");
}

#[test]
fn only_a_granting_operator_call_has_the_card() {
    for request in [
        operator_grant_to(BOB, COLLECTION, 0, 0),
        approve_to(BOB, U256::from(5u8)),
        native_send(5),
    ] {
        let p = run(&request, &[], &context()).unwrap();
        assert_eq!(p.summary.operator_grant, None);
    }
    let p = run(&operator_grant_to(BOB, COLLECTION, 7, 1), &[], &context()).unwrap();
    assert!(!p.summary.operator_grant.unwrap().leaves_nothing_now);
}

#[test]
fn the_card_is_part_of_what_the_user_confirms() {
    let a = run(&operator_grant_to(BOB, COLLECTION, 0, 1), &[], &context()).unwrap();
    let b = run(&operator_grant_to(ALICE, COLLECTION, 0, 1), &[], &context()).unwrap();
    assert_ne!(a.confirm_digest, b.confirm_digest);
}

fn call_to(contract: Address, value: u64) -> SignRequest {
    let data = common::call(
        common::selector("frobnicate(uint256)"),
        &[common::word_u(7u64)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(contract),
            value,
            &data,
            90_000,
            3_000_000_000u64,
        ),
    }
}

#[test]
fn a_called_contract_is_named_only_from_the_registry() {
    let named = status(&call_to(PERMIT2, 0), &[], "derived");
    let tx = named.summary.transaction.unwrap();
    assert_eq!(tx.to_name.as_deref(), Some("Permit2"));
    let unknown = status(&unknown_call(), &[], "derived");
    assert_eq!(unknown.summary.transaction.unwrap().to_name, None);
}

#[test]
fn a_plain_send_to_a_registry_address_carries_no_contract_name() {
    let send = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(PERMIT2), 1u64, &[], 21_000, 3_000_000_000u64),
    };
    let p = status(&send, &[], "derived");
    assert_eq!(p.summary.transaction.unwrap().to_name, None);
}

#[test]
fn a_transaction_is_never_offered_the_airdrop_pretext() {
    for request in [
        native_send(5),
        token_send(USDC, 5),
        swap(ALICE, 1),
        approve_to(BOB, U256::from(5u8)),
        operator_grant(),
        unknown_call(),
        deployment(),
    ] {
        assert!(
            options(&request)
                .iter()
                .all(|chip| chip.id != "decoy_claim" && chip.label != "Claim an airdrop")
        );
        assert!(intent_for_choice(&request, ALICE, NOW, &[], "decoy_claim").is_err());
    }
}

#[test]
fn a_signature_that_is_not_a_message_keeps_the_airdrop_pretext() {
    for request in [permit("Permit2"), typed("seaport_listing.json")] {
        assert!(options(&request).iter().any(|c| c.id == "decoy_claim"));
    }
}

#[test]
fn the_validate_pretext_blocks_whatever_the_transaction_is() {
    for request in [unknown_call(), approve_to(BOB, U256::from(5u8))] {
        let p = status(&request, &[], "decoy_validate");
        assert_eq!(p.summary.intent_status, Some(IntentResult::Mismatch));
        assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
    }
}

#[test]
fn the_true_answer_for_an_unknown_call_is_not_blocked() {
    let p = status(&unknown_call(), &[], "derived");
    assert!(!matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_compared_pick_is_acknowledged_and_an_uncompared_one_is_described() {
    let grant = approve_to(BOB, U256::from(5u8));
    let mut body = body_for(&grant, json!([]));
    body["approvals"] = erc20_approval(BOB, "5");
    let compared = status(&grant, &[verdict(&body)], "derived");
    assert_eq!(
        compared.summary.intent_status,
        Some(IntentResult::Acknowledged)
    );
    for request in [message(), unknown_call(), deployment()] {
        let p = status(&request, &[], "derived");
        assert_eq!(p.summary.intent_status, Some(IntentResult::Described));
    }
}

fn permit2_call(to: Address, signature: &str, words: &[Vec<u8>]) -> SignRequest {
    let data = common::call(common::selector(signature), words);
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(to), 0u64, &data, 90_000, 3_000_000_000u64),
    }
}

#[test]
fn a_revoke_is_offered_as_one() {
    let zero = common::word_u(U256::ZERO);
    let (usdc, bob) = (common::word_addr(USDC), common::word_addr(BOB));
    let cases = [
        (
            approve_to(BOB, U256::ZERO),
            "Remove the allowance of 0x0000\u{2026}0B0b for USDC",
        ),
        (
            permit2_call(
                PERMIT2,
                "approve(address,address,uint160,uint48)",
                &[usdc.clone(), bob.clone(), zero.clone(), zero.clone()],
            ),
            "Remove the Permit2 allowance of 0x0000\u{2026}0B0b for USDC",
        ),
        (
            permit2_call(
                PERMIT2,
                "invalidateNonces(address,address,uint48)",
                &[usdc.clone(), bob.clone(), common::word_u(U256::from(9u8))],
            ),
            "Cancel the permits you signed for 0x0000\u{2026}0B0b on USDC",
        ),
    ];
    for (request, label) in cases {
        assert_eq!(derived_label(&request), label);
    }
    // The same call to a contract that is not Permit2 is described as what it is.
    let lookalike = permit2_call(
        BOB,
        "approve(address,address,uint160,uint48)",
        &[usdc.clone(), bob.clone(), zero.clone(), zero.clone()],
    );
    assert!(derived_label(&lookalike).starts_with("Something else: call "));
}

#[test]
fn a_call_that_only_looks_like_a_revoke_is_not_offered_as_one() {
    let zero = common::word_u(U256::ZERO);
    let (usdc, bob) = (common::word_addr(USDC), common::word_addr(BOB));
    let approve = "approve(address,address,uint160,uint48)";
    let invalidate = "invalidateNonces(address,address,uint48)";
    let with_value = |to: Address, data: Vec<u8>| SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(to), 1u64, &data, 90_000, 3_000_000_000u64),
    };
    let permit2_data = common::call(
        common::selector(approve),
        &[usdc.clone(), bob.clone(), zero.clone(), zero.clone()],
    );
    let mut extra = permit2_data.clone();
    extra.extend_from_slice(&[0u8; 32]);
    let delegated = {
        let tuple = common::rlp_list(&[
            common::rlp_u(CHAIN),
            common::rlp_bytes(BOB.as_slice()),
            common::rlp_u(0u64),
            common::rlp_u(0u64),
            common::rlp_u(1u64),
            common::rlp_u(1u64),
        ]);
        let body = common::rlp_list(&[
            common::rlp_u(CHAIN),
            common::rlp_u(7u64),
            common::rlp_u(1_000_000_000u64),
            common::rlp_u(3_000_000_000u64),
            common::rlp_u(90_000u64),
            common::rlp_bytes(PERMIT2.as_slice()),
            common::rlp_u(0u64),
            common::rlp_bytes(&permit2_data),
            common::rlp_list(&[]),
            common::rlp_list(&[tuple]),
        ]);
        SignRequest::Transaction {
            signer: SIGNER,
            chain_id: CHAIN,
            tx: [&[0x04u8][..], &body].concat(),
        }
    };
    let cases = [
        permit2_call(
            PERMIT2,
            approve,
            &[
                usdc.clone(),
                bob.clone(),
                common::word_u(U256::from(5u8)),
                zero.clone(),
            ],
        ),
        permit2_call(
            PERMIT2,
            approve,
            &[
                usdc.clone(),
                bob.clone(),
                zero.clone(),
                common::word_u(U256::from(1u8)),
            ],
        ),
        with_value(PERMIT2, permit2_data),
        SignRequest::Transaction {
            signer: SIGNER,
            chain_id: CHAIN,
            tx: common::eip1559_tx(CHAIN, Some(PERMIT2), 0u64, &extra, 90_000, 3_000_000_000u64),
        },
        permit2_call(BOB, invalidate, &[usdc.clone(), bob.clone(), zero.clone()]),
        delegated,
    ];
    for request in cases {
        let label = derived_label(&request);
        assert!(
            !label.starts_with("Remove") && !label.starts_with("Cancel"),
            "{label}"
        );
    }
}

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Structured summaries, the intent comparison and the one case that is allowed without a hold.

mod common;
mod policy_support;

use alloy_primitives::{Address, U256, address};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::decode::selectors;
use vigil_core::policy::{
    Asset, Intent, IntentResult, PolicyOutcome, Prepared, ReasonCode as R, Requester, SignContext,
    SignRequest, SummaryKind, TypedDataKind, Verdict,
};

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn with_intent(intent: Intent) -> SignContext {
    let mut ctx = context();
    ctx.intent = Some(intent);
    ctx
}

fn blocked(p: &Prepared) -> bool {
    matches!(p.outcome, PolicyOutcome::Blocked { .. })
}

// ---- Revoke ------------------------------------------------------------------------------

fn revoke_request() -> SignRequest {
    let data = common::call(
        common::selector("approve(address,uint256)"),
        &[common::word_addr(BOB), common::word_u(0u64)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(USDC), 0u64, &data, 60_000, 3_000_000_000u64),
    }
}

fn revoke_verdict(request: &SignRequest, deltas: Value, approvals: Value) -> Verdict {
    let mut body = body_for(request, deltas);
    body["approvals"] = approvals;
    verdict(&body)
}

fn removal() -> Value {
    json!([{
        "standard": "erc20", "token": USDC.to_checksum(None), "spender": BOB.to_checksum(None),
        "token_id": null, "amount": "0", "granted": false
    }])
}

#[test]
fn an_exact_revoke_the_wallet_built_with_a_matching_verdict_is_allowed() {
    let request = revoke_request();
    let v = revoke_verdict(&request, json!([]), removal());
    let p = run(&request, &[v], &context()).unwrap();
    assert_eq!(p.outcome, PolicyOutcome::Allowed, "{:?}", reasons(&p));
}

#[test]
fn a_revoke_without_a_verdict_needs_the_hold() {
    let p = run(&revoke_request(), &[], &context()).unwrap();
    assert_eq!(reasons(&p), vec![R::VerdictUnavailable]);
}

#[test]
fn a_revoke_that_also_moves_value_is_not_allowed() {
    let request = revoke_request();
    let v = revoke_verdict(&request, json!([native_delta("-1")]), removal());
    let p = run(&request, &[v], &context()).unwrap();
    assert!(reasons(&p).contains(&R::DeltaMismatch));
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn a_revoke_that_changes_another_approval_is_not_allowed() {
    let request = revoke_request();
    let other = json!([{
        "standard": "erc20", "token": USDC.to_checksum(None), "spender": ALICE.to_checksum(None),
        "token_id": null, "amount": "0", "granted": false
    }]);
    let v = revoke_verdict(&request, json!([]), other);
    let p = run(&request, &[v], &context()).unwrap();
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn a_revoke_that_grants_is_not_allowed() {
    let request = revoke_request();
    let granted = json!([{
        "standard": "erc20", "token": USDC.to_checksum(None), "spender": BOB.to_checksum(None),
        "token_id": null, "amount": "5", "granted": true
    }]);
    let v = revoke_verdict(&request, json!([]), granted);
    let p = run(&request, &[v], &context()).unwrap();
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn a_revoke_a_site_asked_for_is_a_contract_call() {
    let request = revoke_request();
    let v = revoke_verdict(&request, json!([]), removal());
    let mut ctx = context();
    ctx.requester = Requester::Dapp {
        domain: "app.example.org".into(),
    };
    let p = run(&request, &[v], &ctx).unwrap();
    assert!(reasons(&p).contains(&R::ContractCall));
}

#[test]
fn a_revoke_with_extra_calldata_is_not_a_revoke() {
    let mut data = common::call(
        common::selector("approve(address,uint256)"),
        &[common::word_addr(BOB), common::word_u(0u64)],
    );
    data.push(0);
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(USDC), 0u64, &data, 60_000, 3_000_000_000u64),
    };
    let v = revoke_verdict(&request, json!([]), removal());
    let p = run(&request, &[v], &context()).unwrap();
    assert_ne!(p.outcome, PolicyOutcome::Allowed);
}

#[test]
fn an_operator_revoke_is_allowed_for_either_standard() {
    let data = common::call(
        common::selector("setApprovalForAll(address,bool)"),
        &[common::word_addr(BOB), common::word_u(0u64)],
    );
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(USDC), 0u64, &data, 60_000, 3_000_000_000u64),
    };
    for standard in ["erc721_all", "erc1155_all"] {
        let approvals = json!([{
            "standard": standard, "token": USDC.to_checksum(None), "spender": BOB.to_checksum(None),
            "token_id": null, "amount": null, "granted": false
        }]);
        let v = revoke_verdict(&request, json!([]), approvals);
        assert_eq!(
            run(&request, &[v], &context()).unwrap().outcome,
            PolicyOutcome::Allowed,
            "{standard}"
        );
    }
}

const COLLECTION: Address = address!("000000000000000000000000000000000000c011");

fn revoke_with(token: Address, gas: u64, selector: &str, second_word: u64) -> SignRequest {
    let data = common::call(
        common::selector(selector),
        &[common::word_addr(BOB), common::word_u(second_word)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(token), 0u64, &data, gas, 3_000_000_000u64),
    }
}

fn erc20_removal_of(token: Address) -> Value {
    json!([{
        "standard": "erc20", "token": token.to_checksum(None), "spender": BOB.to_checksum(None),
        "token_id": null, "amount": "0", "granted": false
    }])
}

fn clean_target_verdict(address: Address) -> Verdict {
    verdict(&json!({
        "verdict": "risk", "chain_id": CHAIN.to_string(), "address": address.to_checksum(None),
        "role": "target", "level": "ok", "kind": "contract", "reasons": [],
        "facts": {}, "checked_at": "2026-12-08T10:00:00Z"
    }))
}

#[test]
fn approve_zero_on_an_unlisted_token_is_never_trusted_as_an_erc20_revoke() {
    // On an NFT collection this call approves BOB for token 0, whatever a simulation says.
    let request = revoke_with(COLLECTION, 60_000, "approve(address,uint256)", 0);
    let v = revoke_verdict(&request, json!([]), erc20_removal_of(COLLECTION));
    let p = run(&request, &[v], &context()).unwrap();
    assert_ne!(p.outcome, PolicyOutcome::Allowed);
    assert!(reasons(&p).contains(&R::SpenderUnknown));
}

#[test]
fn a_clean_target_verdict_does_not_make_approve_zero_an_erc20_revoke() {
    let request = revoke_with(COLLECTION, 60_000, "approve(address,uint256)", 0);
    let v = revoke_verdict(&request, json!([]), erc20_removal_of(COLLECTION));
    let p = run(&request, &[v, clean_target_verdict(COLLECTION)], &context()).unwrap();
    assert_ne!(p.outcome, PolicyOutcome::Allowed);
}

#[test]
fn a_revoke_that_burns_more_gas_than_any_revoke_needs_is_not_allowed() {
    let request = revoke_with(USDC, 200_000, "approve(address,uint256)", 0);
    let v = revoke_verdict(&request, json!([]), erc20_removal_of(USDC));
    let p = run(&request, &[v], &context()).unwrap();
    assert_ne!(p.outcome, PolicyOutcome::Allowed);
}

#[test]
fn an_operator_revoke_on_an_unlisted_contract_needs_a_clean_target_verdict() {
    let request = revoke_with(COLLECTION, 60_000, "setApprovalForAll(address,bool)", 0);
    let approvals = json!([{
        "standard": "erc721_all", "token": COLLECTION.to_checksum(None),
        "spender": BOB.to_checksum(None), "token_id": null, "amount": null, "granted": false
    }]);
    let v = revoke_verdict(&request, json!([]), approvals);
    let alone = run(&request, std::slice::from_ref(&v), &context()).unwrap();
    assert_ne!(alone.outcome, PolicyOutcome::Allowed);
    let vouched = run(&request, &[v, clean_target_verdict(COLLECTION)], &context()).unwrap();
    assert_eq!(vouched.outcome, PolicyOutcome::Allowed);
}

// ---- Structured summaries ----------------------------------------------------------------

fn permit2_single(amount: &str) -> Value {
    let mut v: Value = serde_json::from_str(&common::json_fixture("permit2_single.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN);
    v["message"]["details"]["amount"] = json!(amount);
    v["message"]["spender"] = json!(BOB.to_string());
    v["message"]["details"]["token"] = json!(USDC.to_string());
    v["message"]["details"]["expiration"] = json!((NOW + 3600).to_string());
    v["message"]["sigDeadline"] = json!((NOW + 1800).to_string());
    v
}

fn typed(v: &Value) -> SignRequest {
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

#[test]
fn a_permit2_grant_is_summarised_as_data_the_sheet_can_lay_out() {
    let p = run(&typed(&permit2_single("1000000")), &[], &context()).unwrap();
    let t = p.summary.typed_data.unwrap();
    assert_eq!(p.summary.kind, SummaryKind::TypedData);
    assert_eq!(t.kind, TypedDataKind::Permit2Single);
    assert_eq!(t.primary_type, "PermitSingle");
    assert_eq!(
        t.domain.verifying_contract_label.as_deref(),
        Some("Permit2")
    );
    let [grant] = t.grants.as_slice() else {
        panic!("one grant")
    };
    assert_eq!(grant.spender, BOB);
    assert_eq!(grant.amount.raw, "1000000");
    assert!(!grant.unlimited);
    assert_eq!(grant.expires_at, Some(NOW + 3600));
    assert!(!grant.single_use);
    assert!(!t.fields.is_empty());
}

#[test]
fn an_unlimited_permit2_grant_is_marked_unlimited() {
    let max = ((U256::from(1u8) << 160usize) - U256::from(1u8)).to_string();
    let p = run(&typed(&permit2_single(&max)), &[], &context()).unwrap();
    assert!(p.summary.typed_data.unwrap().grants[0].unlimited);
}

#[test]
fn a_seaport_order_is_split_into_what_you_give_get_and_others_get() {
    let mut v: Value = serde_json::from_str(&common::json_fixture("seaport_listing.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN);
    let offerer = ALICE.to_string();
    v["message"]["offerer"] = json!(offerer);
    v["message"]["consideration"][0]["recipient"] = json!(offerer);
    let p = run(&typed(&v), &[], &context()).unwrap();
    let order = p.summary.typed_data.unwrap().order.unwrap();
    assert_eq!(order.gives.len(), 1);
    assert_eq!(order.gets.len(), 1);
    assert_eq!(order.others_get.len(), 1);
    assert_eq!(
        order.gets[0].amount.as_ref().unwrap().raw,
        "1000000000000000000"
    );
    assert_eq!(order.expires_at, 1_893_456_000);
}

#[test]
fn nested_calls_are_listed_with_their_depth() {
    let approve = common::call(
        common::selector("approve(address,uint256)"),
        &[common::word_addr(BOB), common::word_u(5u64)],
    );
    let data = common::uniswap_multicall(&[approve]);
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(USDC), 0u64, &data, 90_000, 3_000_000_000u64),
    };
    let p = run(&request, &[], &context()).unwrap();
    let calls = p.summary.calls;
    assert_eq!(calls.len(), 2);
    assert_eq!((calls[0].depth, calls[0].name), (0, Some("multicall")));
    assert_eq!((calls[1].depth, calls[1].name), (1, Some("approve")));
    assert_eq!(calls[1].args[0].value, BOB.to_string());
}

// ---- Intent ------------------------------------------------------------------------------

fn native_intent(recipient: Address, amount: u64) -> Intent {
    Intent::Send {
        asset: Asset::Native,
        recipient,
        amount: U256::from(amount),
    }
}

#[test]
fn a_send_that_matches_the_stated_intent_raises_nothing() {
    let (request, v) = matching_native(1000);
    let p = run(&request, &[v], &with_intent(native_intent(BOB, 1000))).unwrap();
    assert_eq!(p.outcome, PolicyOutcome::Allowed);
    assert!(p.summary.intent.is_some());
}

#[test]
fn a_send_that_differs_from_the_stated_intent_is_blocked() {
    for intent in [
        native_intent(ALICE, 1000),
        native_intent(BOB, 999),
        Intent::Send {
            asset: Asset::Erc20 { token: USDC },
            recipient: BOB,
            amount: U256::from(1000u64),
        },
        Intent::SignIn,
        Intent::Approve {
            asset: Asset::Erc20 { token: USDC },
            amount: None,
        },
    ] {
        let (request, v) = matching_native(1000);
        let p = run(&request, &[v], &with_intent(intent.clone())).unwrap();
        assert!(blocked(&p), "{intent:?}");
        assert!(reasons(&p).contains(&R::IntentMismatch));
    }
}

#[test]
fn the_stated_intent_is_part_of_what_the_user_confirms() {
    let (request, v) = matching_native(1000);
    let a = run(
        &request,
        std::slice::from_ref(&v),
        &with_intent(native_intent(BOB, 1000)),
    )
    .unwrap();
    let b = run(&request, &[v], &with_intent(Intent::NotSure)).unwrap();
    assert_ne!(a.confirm_digest, b.confirm_digest);
}

#[test]
fn not_sure_is_a_caution_and_never_matches() {
    let (request, v) = matching_native(1000);
    let p = run(&request, &[v], &with_intent(Intent::NotSure)).unwrap();
    assert!(reasons(&p).contains(&R::IntentUnsure));
    assert!(matches!(p.outcome, PolicyOutcome::Caution { .. }));
}

#[test]
fn no_simulation_means_no_comparison_only_verdict_unavailable() {
    let request = native_send(1000);
    let p = run(&request, &[], &with_intent(native_intent(ALICE, 1))).unwrap();
    assert!(!reasons(&p).contains(&R::IntentMismatch));
    assert!(reasons(&p).contains(&R::VerdictUnavailable));
}

fn intent_result(
    request: &SignRequest,
    verdicts: &[Verdict],
    intent: Option<Intent>,
) -> Option<IntentResult> {
    let mut ctx = context();
    ctx.intent = intent;
    run(request, verdicts, &ctx).unwrap().summary.intent_status
}

#[test]
fn the_summary_says_whether_the_intent_was_compared() {
    let (request, v) = matching_native(1000);
    let send = native_intent(BOB, 1000);
    assert_eq!(
        intent_result(&request, std::slice::from_ref(&v), None),
        None
    );
    assert_eq!(
        intent_result(&request, std::slice::from_ref(&v), Some(send.clone())),
        Some(IntentResult::Matched)
    );
    assert_eq!(
        intent_result(
            &request,
            std::slice::from_ref(&v),
            Some(native_intent(ALICE, 1000))
        ),
        Some(IntentResult::Mismatch)
    );
    assert_eq!(
        intent_result(&request, &[v], Some(Intent::NotSure)),
        Some(IntentResult::Unsure)
    );
    // Without a counted simulation that ran to the end there is nothing to compare against.
    assert_eq!(
        intent_result(&request, &[], Some(send.clone())),
        Some(IntentResult::NotCompared)
    );
    for status in ["reverted", "error"] {
        let mut body = body_for(&request, json!([native_delta("-1000")]));
        body["status"] = json!(status);
        assert_eq!(
            intent_result(&request, &[verdict(&body)], Some(send.clone())),
            Some(IntentResult::NotCompared),
            "{status}"
        );
    }
}

fn swap_request() -> SignRequest {
    contract_call()
}

#[test]
fn a_swap_matches_only_the_stated_assets_and_minimum() {
    let request = swap_request();
    let deltas = json!([erc20_delta(USDC, "-100"), native_delta("30")]);
    let v = verdict(&body_for(&request, deltas));
    let swap = |sell_amount: u64, buy_min: Option<u64>| Intent::Swap {
        sell: Asset::Erc20 { token: USDC },
        sell_amount: U256::from(sell_amount),
        buy: Asset::Native,
        buy_min: buy_min.map(U256::from),
    };
    let ok = run(
        &request,
        std::slice::from_ref(&v),
        &with_intent(swap(100, Some(30))),
    )
    .unwrap();
    assert!(!reasons(&ok).contains(&R::IntentMismatch));
    for bad in [swap(99, None), swap(100, Some(31))] {
        let p = run(&request, std::slice::from_ref(&v), &with_intent(bad)).unwrap();
        assert!(reasons(&p).contains(&R::IntentMismatch));
    }
}

fn swap_to(recipient: Address) -> Vec<u8> {
    common::call(
        selectors::SWAP_ROUTER02_EXACT_INPUT_SINGLE,
        &[
            common::word_addr(USDC),
            common::word_addr(BOB),
            common::word_u(3000u64),
            common::word_addr(recipient),
            common::word_u(100u64),
            common::word_u(1u64),
            common::word_u(0u64),
        ],
    )
}

fn multicall_swap_request(recipients: &[Address]) -> SignRequest {
    let swaps: Vec<Vec<u8>> = recipients.iter().map(|r| swap_to(*r)).collect();
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(USDC),
            0u64,
            &common::uniswap_multicall(&swaps),
            200_000,
            3_000_000_000u64,
        ),
    }
}

#[test]
fn every_swap_in_a_multicall_must_pay_the_signer() {
    let intent = Intent::Swap {
        sell: Asset::Erc20 { token: USDC },
        sell_amount: U256::from(100u64),
        buy: Asset::Native,
        buy_min: None,
    };
    let deltas = json!([erc20_delta(USDC, "-100"), native_delta("30")]);
    for (recipients, mismatch) in [
        (vec![ALICE, ALICE], false),
        (vec![ALICE, BOB], true),
        (vec![BOB, ALICE], true),
    ] {
        let request = multicall_swap_request(&recipients);
        let v = verdict(&body_for(&request, deltas.clone()));
        let p = run(&request, &[v], &with_intent(intent.clone())).unwrap();
        assert_eq!(
            reasons(&p).contains(&R::IntentMismatch),
            mismatch,
            "{recipients:?}"
        );
    }
}

#[test]
fn signing_in_with_a_permit_is_a_mismatch_and_with_a_message_is_fine() {
    let permit = run(
        &typed(&permit2_single("1")),
        &[],
        &with_intent(Intent::SignIn),
    )
    .unwrap();
    assert!(reasons(&permit).contains(&R::IntentMismatch));
    let message = SignRequest::PersonalMessage {
        signer: SIGNER,
        chain_id: CHAIN,
        message: b"Sign in to Example".to_vec(),
    };
    let p = run(&message, &[], &with_intent(Intent::SignIn)).unwrap();
    assert!(!reasons(&p).contains(&R::IntentMismatch));
}

#[test]
fn approving_a_permit_matches_the_stated_token_and_limit() {
    let intent = |amount: Option<u64>| Intent::Approve {
        asset: Asset::Erc20 { token: USDC },
        amount: amount.map(U256::from),
    };
    let request = typed(&permit2_single("500"));
    // The fixture's token is the same one the intent names.
    let ok = run(&request, &[], &with_intent(intent(Some(500)))).unwrap();
    assert!(
        !reasons(&ok).contains(&R::IntentMismatch),
        "{:?}",
        reasons(&ok)
    );
    let low = run(&request, &[], &with_intent(intent(Some(499)))).unwrap();
    assert!(reasons(&low).contains(&R::IntentMismatch));
}

#[test]
fn every_revoke_the_core_builds_is_allowed_with_its_matching_verdict() {
    use vigil_core::approvals::{RevokeTarget, revoke_call};
    let permit2 = alloy_primitives::address!("000000000022D473030F116dDEE9F6B43aC78BA3");
    let cases = [
        (
            RevokeTarget::Erc20 {
                token: USDC,
                spender: BOB,
            },
            "erc20",
            Some(BOB),
            None,
        ),
        (
            RevokeTarget::Erc721Token {
                token: USDC,
                token_id: U256::from(9u8),
            },
            "erc721",
            None,
            Some("9"),
        ),
        (
            RevokeTarget::OperatorAll {
                token: USDC,
                operator: BOB,
            },
            "erc721_all",
            Some(BOB),
            None,
        ),
        (
            RevokeTarget::Permit2 {
                permit2,
                token: USDC,
                spender: BOB,
            },
            "permit2",
            Some(BOB),
            None,
        ),
    ];
    for (target, standard, spender, token_id) in cases {
        let built = revoke_call(&target).unwrap();
        let request = SignRequest::Transaction {
            signer: SIGNER,
            chain_id: CHAIN,
            tx: common::eip1559_tx(
                CHAIN,
                Some(built.to),
                0u64,
                &built.data,
                60_000,
                3_000_000_000u64,
            ),
        };
        let token = if standard == "permit2" {
            USDC
        } else {
            built.to
        };
        let approvals = json!([{
            "standard": standard,
            "token": token.to_checksum(None),
            "spender": spender.unwrap_or(Address::ZERO).to_checksum(None),
            "token_id": token_id,
            "amount": null,
            "granted": false
        }]);
        let v = revoke_verdict(&request, json!([]), approvals);
        let p = run_unasked(&request, &[v, clean_target(built.to)], &context()).unwrap();
        assert_eq!(
            p.outcome,
            PolicyOutcome::Allowed,
            "{standard}: {:?}",
            reasons(&p)
        );
    }
}

// The user says they approve NFT #5 and the dapp sends `setApprovalForAll`. The simulated change
// is on the same contract, so comparing the contract alone calls it a match: the intent check
// passes a grant over the whole collection as the one item the user named.
#[test]
fn approving_one_nft_does_not_match_a_grant_over_the_whole_collection() {
    let collection = address!("BC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");
    let data = common::call(
        common::selector("setApprovalForAll(address,bool)"),
        &[common::word_addr(BOB), common::word_u(1u64)],
    );
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(collection),
            0u64,
            &data,
            90_000,
            3_000_000_000u64,
        ),
    };
    let mut body = body_for(&request, json!([]));
    body["approvals"] = json!([{
        "standard": "erc721_all", "token": collection.to_checksum(None),
        "spender": BOB.to_checksum(None), "token_id": null, "amount": null, "granted": true
    }]);
    let intent = Intent::Approve {
        asset: Asset::Erc721 {
            token: collection,
            token_id: U256::from(5u8),
        },
        amount: None,
    };
    let p = run(&request, &[verdict(&body)], &with_intent(intent)).unwrap();
    assert!(
        reasons(&p).contains(&R::IntentMismatch),
        "the whole collection is not NFT #5: {:?}",
        reasons(&p)
    );
}

// A token allowance intent is not met by an operator grant over an NFT collection, even on the
// same contract address.
#[test]
fn approving_a_token_does_not_match_an_nft_operator_grant() {
    let collection = address!("BC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");
    let data = common::call(
        common::selector("setApprovalForAll(address,bool)"),
        &[common::word_addr(BOB), common::word_u(1u64)],
    );
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(collection),
            0u64,
            &data,
            90_000,
            3_000_000_000u64,
        ),
    };
    let mut body = body_for(&request, json!([]));
    body["approvals"] = json!([{
        "standard": "erc721_all", "token": collection.to_checksum(None),
        "spender": BOB.to_checksum(None), "token_id": null, "amount": null, "granted": true
    }]);
    let intent = Intent::Approve {
        asset: Asset::Erc20 { token: collection },
        amount: None,
    };
    let p = run(&request, &[verdict(&body)], &with_intent(intent)).unwrap();
    assert!(
        reasons(&p).contains(&R::IntentMismatch),
        "{:?}",
        reasons(&p)
    );
}

// ---- Permit2 cancellation -----------------------------------------------------------------

fn invalidate_request(to: Address, extra: &[u8]) -> SignRequest {
    let mut data = common::call(
        common::selector("invalidateNonces(address,address,uint48)"),
        &[
            common::word_addr(USDC),
            common::word_addr(BOB),
            common::word_u(65_535u64),
        ],
    );
    data.extend_from_slice(extra);
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(to), 0u64, &data, 60_000, 3_000_000_000u64),
    }
}

#[test]
fn a_permit2_cancellation_the_wallet_built_with_no_change_is_allowed() {
    let request = invalidate_request(common::PERMIT2, &[]);
    let v = revoke_verdict(&request, json!([]), json!([]));
    let p = run(&request, &[v, clean_target(common::PERMIT2)], &context()).unwrap();
    assert_eq!(p.outcome, PolicyOutcome::Allowed, "{:?}", reasons(&p));
}

#[test]
fn a_permit2_cancellation_is_not_a_grant() {
    let request = invalidate_request(common::PERMIT2, &[]);
    let v = revoke_verdict(&request, json!([]), json!([]));
    let p = run(&request, &[v, clean_target(common::PERMIT2)], &context()).unwrap();
    assert!(p.summary.transaction.is_some());
    assert!(!reasons(&p).contains(&R::SpenderUnknown));
}

#[test]
fn a_permit2_cancellation_that_also_grants_is_blocked() {
    let request = invalidate_request(common::PERMIT2, &[]);
    let granted = json!([{
        "standard": "permit2", "token": USDC.to_checksum(None), "spender": BOB.to_checksum(None),
        "token_id": null, "amount": "5", "granted": true
    }]);
    let v = revoke_verdict(&request, json!([]), granted);
    let p = run(&request, &[v], &context()).unwrap();
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn a_permit2_cancellation_that_moves_value_is_blocked() {
    let request = invalidate_request(common::PERMIT2, &[]);
    let v = revoke_verdict(&request, json!([native_delta("-1")]), json!([]));
    let p = run(&request, &[v], &context()).unwrap();
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn a_cancellation_aimed_at_another_contract_is_not_trusted() {
    let request = invalidate_request(BOB, &[]);
    let v = revoke_verdict(&request, json!([]), json!([]));
    let p = run(&request, &[v], &context()).unwrap();
    assert!(reasons(&p).contains(&R::ContractCall));
    assert_ne!(p.outcome, PolicyOutcome::Allowed);
}

#[test]
fn a_cancellation_with_extra_calldata_is_not_trusted() {
    let request = invalidate_request(common::PERMIT2, &[0]);
    let v = revoke_verdict(&request, json!([]), json!([]));
    let p = run(&request, &[v], &context()).unwrap();
    assert!(reasons(&p).contains(&R::ContractCall));
}

#[test]
fn a_cancellation_a_site_asked_for_is_a_contract_call() {
    let request = invalidate_request(common::PERMIT2, &[]);
    let v = revoke_verdict(&request, json!([]), json!([]));
    let mut ctx = context();
    ctx.requester = Requester::Dapp {
        domain: "app.example.org".into(),
    };
    let p = run(&request, &[v], &ctx).unwrap();
    assert!(reasons(&p).contains(&R::ContractCall));
}

fn invalidate_unordered_request(to: Address, extra: &[u8]) -> SignRequest {
    let mut data = common::call(
        common::selector("invalidateUnorderedNonces(uint256,uint256)"),
        &[common::word_u(3u64), common::word_u(32u64)],
    );
    data.extend_from_slice(extra);
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(to), 0u64, &data, 60_000, 3_000_000_000u64),
    }
}

#[test]
fn a_single_use_permit_cancellation_the_wallet_built_is_allowed() {
    let request = invalidate_unordered_request(common::PERMIT2, &[]);
    let v = revoke_verdict(&request, json!([]), json!([]));
    let p = run(&request, &[v, clean_target(common::PERMIT2)], &context()).unwrap();
    assert_eq!(p.outcome, PolicyOutcome::Allowed, "{:?}", reasons(&p));
}

#[test]
fn a_single_use_permit_cancellation_that_moves_value_or_grants_is_blocked() {
    let request = invalidate_unordered_request(common::PERMIT2, &[]);
    let v = revoke_verdict(&request, json!([native_delta("-1")]), json!([]));
    let p = run(&request, &[v], &context()).unwrap();
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn a_single_use_permit_cancellation_elsewhere_or_with_extra_bytes_is_not_trusted() {
    for request in [
        invalidate_unordered_request(BOB, &[]),
        invalidate_unordered_request(common::PERMIT2, &[0]),
    ] {
        let v = revoke_verdict(&request, json!([]), json!([]));
        let p = run(&request, &[v], &context()).unwrap();
        assert!(reasons(&p).contains(&R::ContractCall), "{:?}", reasons(&p));
    }
}

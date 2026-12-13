#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    clippy::type_complexity,
    reason = "test code asserts by panicking"
)]

//! The signing policy: outcomes, reasons and fail-closed behaviour.

mod common;
mod policy_support;

use alloy_primitives::U256;
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::policy::{
    ApprovalStandard, Asset, AssetInfo, ChainHead, PolicyOutcome, Prepared, ReasonCode as R,
    Requester, SignContext, SignError, SignRequest, SimulationStatus, Verdict,
};

fn prepared(request: &SignRequest, verdicts: &[Verdict]) -> Prepared {
    run(request, verdicts, &context()).unwrap()
}

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn caution(reasons: &[R]) -> PolicyOutcome {
    PolicyOutcome::Caution {
        reasons: reasons.to_vec(),
    }
}

fn unavailable(request: &SignRequest, verdicts: &[Verdict]) -> bool {
    reasons(&prepared(request, verdicts)) == vec![R::VerdictUnavailable]
}

// ---- Allowed ---------------------------------------------------------------------------

#[test]
fn a_native_send_with_a_matching_verdict_is_allowed() {
    let (request, verdict) = matching_native(10_000_000_000_000_000);
    let p = prepared(&request, &[verdict]);
    assert_eq!(p.outcome, PolicyOutcome::Allowed);
    let sim = p.summary.simulation.unwrap();
    assert_eq!(sim.status, SimulationStatus::Success);
    assert_eq!(sim.deltas[0].display.as_deref(), Some("\u{2212}0.01 ETH"));
    assert_eq!(
        (sim.gas_used, sim.block_number, sim.expires_at),
        (21_000, 100, NOW + 50)
    );
}

#[test]
fn a_listed_token_transfer_with_a_matching_verdict_is_allowed() {
    let request = token_send(USDC, 1_500_000);
    let body = body_for(&request, json!([erc20_delta(USDC, "-1500000")]));
    let p = prepared(&request, &[verdict(&body), clean_recipient(BOB)]);
    assert_eq!(p.outcome, PolicyOutcome::Allowed);
    let transfer = p.summary.transaction.unwrap().transfer.unwrap();
    assert_eq!(transfer.recipient, BOB);
    assert_eq!(transfer.amount.display.as_deref(), Some("1.5 USDC"));
    assert_eq!(transfer.amount.raw, "1500000");
}

#[test]
fn a_dapp_may_ask_for_a_plain_send() {
    let (request, verdict) = matching_native(5);
    let mut ctx = context();
    ctx.requester = Requester::Dapp {
        domain: "app.example.org".into(),
    };
    let p = run(&request, &[verdict], &ctx).unwrap();
    assert_eq!(p.outcome, PolicyOutcome::Allowed);
    assert_eq!(p.summary.requester, ctx.requester);
}

// ---- Missing or unusable verdicts ---------------------------------------------------------

#[test]
fn without_a_verdict_a_send_is_caution_verdict_unavailable() {
    let p = prepared(&native_send(5), &[]);
    assert_eq!(p.outcome, caution(&[R::VerdictUnavailable]));
    assert!(p.summary.simulation.is_none());
}

#[test]
fn a_verdict_for_another_transaction_does_not_count() {
    let (request, _) = matching_native(5);
    let other = native_send(6);
    let body = body_for(&other, json!([native_delta("-6")]));
    assert!(unavailable(&request, &[verdict(&body)]));
}

#[test]
fn a_verdict_for_another_signer_does_not_count() {
    let (request, _) = matching_native(5);
    let mut body = body_for(&request, json!([native_delta("-5")]));
    body["from"] = json!(BOB.to_checksum(None));
    assert!(unavailable(&request, &[verdict(&body)]));
}

#[test]
fn a_body_that_is_not_a_simulation_does_not_count() {
    let (request, _) = matching_native(5);
    for tag in ["risk", "Simulation", ""] {
        let mut body = body_for(&request, json!([native_delta("-5")]));
        body["verdict"] = json!(tag);
        assert!(unavailable(&request, &[verdict(&body)]), "{tag}");
    }
}

#[test]
fn a_verdict_for_another_chain_does_not_count() {
    let (request, _) = matching_native(5);
    let body = body_for(&request, json!([native_delta("-5")]));
    let wrong_chain = verdict_with(&body, &header(1), REQUEST_HASH);
    assert!(unavailable(&request, &[wrong_chain]));
}

#[test]
fn an_expired_verdict_does_not_count() {
    let (request, _) = matching_native(5);
    let body = body_for(&request, json!([native_delta("-5")]));
    let mut h = header(CHAIN);
    h.expires_at = NOW;
    assert!(unavailable(
        &request,
        &[verdict_with(&body, &h, REQUEST_HASH)]
    ));
    h.expires_at = NOW + 1;
    assert_eq!(
        prepared(&request, &[verdict_with(&body, &h, REQUEST_HASH)]).outcome,
        PolicyOutcome::Allowed
    );
}

#[test]
fn a_verdict_older_than_min_block_does_not_count() {
    let (request, mut v) = matching_native(5);
    v.min_block = 101;
    assert!(unavailable(&request, &[v]));
}

#[test]
fn a_verdict_answering_another_request_hash_does_not_count() {
    let (request, mut v) = matching_native(5);
    v.request_hash = vec![1; 32];
    assert!(unavailable(&request, &[v]));
}

#[test]
fn a_tampered_verdict_does_not_count() {
    let (request, mut v) = matching_native(5);
    let last = v.envelope.len() - 5;
    v.envelope[last] ^= 1;
    assert!(unavailable(&request, &[v]));
}

#[test]
fn garbage_is_not_a_verdict() {
    let (request, _) = matching_native(5);
    let junk = Verdict {
        envelope: b"{}".to_vec(),
        request_hash: vec![0; 32],
        min_block: 0,
    };
    assert!(unavailable(&request, &[junk]));
}

#[test]
fn two_verdicts_that_both_pass_count_for_nothing() {
    let (request, v) = matching_native(5);
    assert!(unavailable(&request, &[v.clone(), v.clone()]));
    // One bad verdict beside one good one leaves the good one.
    let mut bad = v.clone();
    bad.request_hash = vec![1; 32];
    assert_eq!(
        prepared(&request, &[bad, v]).outcome,
        PolicyOutcome::Allowed
    );
}

#[test]
fn malformed_bodies_do_not_count() {
    let (request, _) = matching_native(5);
    let good = body_for(&request, json!([native_delta("-5")]));
    let cases: Vec<(&str, Box<dyn Fn(&mut Value)>)> = vec![
        (
            "gas_used hex",
            Box::new(|b| b["gas_used"] = json!("0x5208")),
        ),
        (
            "gas_used zero-padded",
            Box::new(|b| b["gas_used"] = json!("021000")),
        ),
        (
            "gas_used too large",
            Box::new(|b| b["gas_used"] = json!("18446744073709551616")),
        ),
        (
            "gas limit too large",
            Box::new(|b| b["block_gas_limit"] = json!("18446744073709551616")),
        ),
        (
            "base fee negative",
            Box::new(|b| b["base_fee_per_gas"] = json!("-1")),
        ),
        (
            "missing field",
            Box::new(|b| {
                b.as_object_mut().unwrap().remove("gas_used");
            }),
        ),
        (
            "too many deltas",
            Box::new(|b| b["deltas"] = json!(vec![native_delta("-1"); 129])),
        ),
        (
            "too many approvals",
            Box::new(|b| b["approvals"] = json!(vec![json!({}); 129])),
        ),
        (
            "revert data on success",
            Box::new(|b| b["revert_data"] = json!("08c379a0")),
        ),
        (
            "from not an address",
            Box::new(|b| b["from"] = json!("alice")),
        ),
    ];
    for (name, change) in cases {
        let mut body = good.clone();
        change(&mut body);
        assert!(unavailable(&request, &[verdict(&body)]), "{name}");
    }
}

#[test]
fn bodies_at_the_size_limits_still_count() {
    let (request, _) = matching_native(5);
    let mut body = body_for(&request, json!([native_delta("-5")]));
    body["approvals"] = json!(vec![
        json!({
            "standard": "erc721_all", "token": USDC.to_checksum(None), "spender": BOB.to_checksum(None),
            "token_id": null, "amount": null, "granted": false
        });
        128
    ]);
    let p = prepared(&request, &[verdict(&body)]);
    assert_eq!(p.outcome, caution(&[R::DeltaMismatch]));
    assert_eq!(p.summary.simulation.unwrap().approvals.len(), 128);
}

#[test]
fn unknown_fields_in_a_body_are_ignored() {
    let (request, _) = matching_native(5);
    let mut body = body_for(&request, json!([native_delta("-5")]));
    body["later_addition"] = json!(true);
    assert_eq!(
        prepared(&request, &[verdict(&body)]).outcome,
        PolicyOutcome::Allowed
    );
}

#[test]
fn a_zero_or_misspelled_delta_amount_does_not_count() {
    let (request, _) = matching_native(5);
    for amount in ["0", "-0", "-05", "+5", "", "-"] {
        let body = body_for(&request, json!([native_delta(amount)]));
        assert!(unavailable(&request, &[verdict(&body)]), "{amount:?}");
    }
}

// ---- Verdict content ---------------------------------------------------------------------

#[test]
fn deltas_that_are_not_exactly_the_send_are_a_mismatch() {
    let (request, _) = matching_native(5);
    let cases = [
        ("none", json!([])),
        ("wrong amount", json!([native_delta("-6")])),
        ("positive", json!([native_delta("5")])),
        ("wrong asset", json!([erc20_delta(USDC, "-5")])),
        (
            "extra",
            json!([native_delta("-5"), erc20_delta(USDC, "-1")]),
        ),
        (
            "gain beside it",
            json!([native_delta("-5"), erc20_delta(USDC, "1")]),
        ),
    ];
    for (name, deltas) in cases {
        let body = body_for(&request, deltas);
        let p = prepared(&request, &[verdict(&body)]);
        assert_eq!(p.outcome, caution(&[R::DeltaMismatch]), "{name}");
        assert!(p.summary.simulation.is_some(), "{name}");
    }
}

#[test]
fn an_approval_beside_a_send_is_a_mismatch() {
    let (request, _) = matching_native(5);
    let mut body = body_for(&request, json!([native_delta("-5")]));
    body["approvals"] = json!([{
        "standard": "erc20", "token": USDC.to_checksum(None), "spender": BOB.to_checksum(None),
        "token_id": null, "amount": "100", "granted": true
    }]);
    let p = prepared(&request, &[verdict(&body)]);
    assert_eq!(p.outcome, caution(&[R::DeltaMismatch]));
    let approval = &p.summary.simulation.unwrap().approvals[0];
    assert_eq!(
        approval.amount.as_ref().unwrap().display.as_deref(),
        Some("0.0001 USDC")
    );
    assert!(!approval.unlimited && approval.granted);
}

#[test]
fn a_send_of_nothing_is_never_allowed() {
    let request = native_send(0);
    let body = body_for(&request, json!([]));
    assert_eq!(
        prepared(&request, &[verdict(&body)]).outcome,
        caution(&[R::DeltaMismatch])
    );
}

fn revert_with(data: &str) -> Prepared {
    let (request, _) = matching_native(5);
    let mut body = body_for(&request, json!([]));
    body["status"] = json!("reverted");
    body["revert_data"] = json!(data);
    prepared(&request, &[verdict(&body)])
}

fn revert_reason(p: Prepared) -> Option<String> {
    match p.summary.simulation.unwrap().status {
        SimulationStatus::Reverted { reason } => reason,
        other => panic!("{other:?}"),
    }
}

fn error_string(text: &str) -> String {
    let padding = (32 - text.len() % 32) % 32;
    format!(
        "08c379a0{:064x}{:064x}{}{}",
        32,
        text.len(),
        alloy_primitives::hex::encode(text),
        "0".repeat(padding * 2)
    )
}

#[test]
fn a_reverted_simulation_is_caution_with_the_decoded_reason() {
    let p = revert_with(&error_string("no funds"));
    assert_eq!(p.outcome, caution(&[R::SimulationReverted]));
    assert_eq!(revert_reason(p).as_deref(), Some("no funds"));
}

#[test]
fn panics_are_named_and_other_revert_data_has_no_reason() {
    assert_eq!(
        revert_reason(revert_with(&format!("4e487b71{:064x}", 0x11))).as_deref(),
        Some("Panic code 0x11")
    );
    for data in ["deadbeef", "", "08c379a0", "4e487b71"] {
        assert_eq!(revert_reason(revert_with(data)), None, "{data:?}");
    }
}

#[test]
fn revert_text_is_cut_to_120_characters_and_cleaned() {
    let text = revert_reason(revert_with(&error_string(&"x".repeat(300)))).unwrap();
    assert_eq!(text.chars().count(), 120);
    let text = revert_reason(revert_with(&error_string("a\u{200b}b"))).unwrap();
    assert_eq!(text, "ab");
}

#[test]
fn a_simulation_error_is_caution_simulation_failed() {
    let (request, _) = matching_native(5);
    let mut body = body_for(&request, json!([]));
    body["status"] = json!("error");
    let p = prepared(&request, &[verdict(&body)]);
    assert_eq!(p.outcome, caution(&[R::SimulationFailed]));
    assert_eq!(
        p.summary.simulation.unwrap().status,
        SimulationStatus::Failed
    );
}

#[test]
fn an_unknown_status_or_standard_makes_the_whole_verdict_an_error() {
    let (request, _) = matching_native(5);
    let mut unknown_status = body_for(&request, json!([native_delta("-5")]));
    unknown_status["status"] = json!("partial");
    let unknown_delta = body_for(
        &request,
        json!([{"standard": "erc999", "token": null, "token_id": null, "amount": "-5"}]),
    );
    let mut unknown_approval = body_for(&request, json!([native_delta("-5")]));
    unknown_approval["approvals"] = json!([{
        "standard": "erc999", "token": USDC.to_checksum(None), "spender": BOB.to_checksum(None),
        "token_id": null, "amount": null, "granted": true
    }]);
    for body in [unknown_status, unknown_delta, unknown_approval] {
        let p = prepared(&request, &[verdict(&body)]);
        assert_eq!(p.outcome, caution(&[R::SimulationFailed]));
        let sim = p.summary.simulation.unwrap();
        assert!(sim.deltas.is_empty() && sim.approvals.is_empty());
    }
}

// ---- What a verdict body may hold ---------------------------------------------------------

fn counted(request: &SignRequest, body: &Value) -> bool {
    prepared(request, &[verdict(body)])
        .summary
        .simulation
        .is_some()
}

#[test]
fn a_body_with_too_many_entries_does_not_count() {
    let (request, _) = matching_native(5);
    for (n, ok) in [(128usize, true), (129, false)] {
        let deltas: Vec<Value> = (0..n).map(|_| native_delta("-1")).collect();
        assert_eq!(
            counted(&request, &body_for(&request, json!(deltas))),
            ok,
            "deltas {n}"
        );
        let mut body = body_for(&request, json!([native_delta("-5")]));
        body["approvals"] = json!(
            (0..n)
                .map(|_| json!({
                    "standard": "erc20", "token": USDC.to_checksum(None),
                    "spender": BOB.to_checksum(None), "token_id": null,
                    "amount": "1", "granted": true
                }))
                .collect::<Vec<_>>()
        );
        assert_eq!(counted(&request, &body), ok, "approvals {n}");
    }
}

#[test]
fn nft_deltas_are_read_and_a_standard_with_the_wrong_fields_is_malformed() {
    let (request, _) = matching_native(5);
    let nft = |standard: &str| json!({"standard": standard, "token": USDC.to_checksum(None), "token_id": "7", "amount": "-1"});
    for standard in ["erc721", "erc1155"] {
        let body = body_for(&request, json!([nft(standard)]));
        let p = prepared(&request, &[verdict(&body)]);
        let sim = p.summary.simulation.unwrap();
        assert_eq!(sim.status, SimulationStatus::Success, "{standard}");
        assert!(
            matches!(
                sim.deltas[0].asset,
                Asset::Erc721 { token_id, .. } | Asset::Erc1155 { token_id, .. }
                    if token_id == U256::from(7u8)
            ),
            "{standard}"
        );
    }
    let malformed = [
        json!({"standard": "erc721", "token": USDC.to_checksum(None), "token_id": null, "amount": "-1"}),
        json!({"standard": "erc1155", "token": null, "token_id": "7", "amount": "-1"}),
        json!({"standard": "native", "token": USDC.to_checksum(None), "token_id": null, "amount": "-1"}),
        json!({"standard": "erc20", "token": USDC.to_checksum(None), "token_id": "7", "amount": "-1"}),
    ];
    for delta in malformed {
        assert!(
            !counted(&request, &body_for(&request, json!([delta.clone()]))),
            "{delta}"
        );
    }
}

#[test]
fn every_approval_standard_is_read() {
    let (request, _) = matching_native(5);
    let cases = [
        ("erc20", ApprovalStandard::Erc20),
        ("erc721", ApprovalStandard::Erc721),
        ("erc721_all", ApprovalStandard::Erc721All),
        ("erc1155_all", ApprovalStandard::Erc1155All),
        ("permit2", ApprovalStandard::Permit2),
    ];
    for (wire, standard) in cases {
        let body = approval_body(&request, wire, U256::from(1u8));
        let p = prepared(&request, &[verdict(&body)]);
        assert_eq!(
            p.summary.simulation.unwrap().approvals[0].standard,
            standard,
            "{wire}"
        );
    }
}

#[test]
fn revert_data_is_lowercase_hex_of_at_most_1024_bytes() {
    let (request, _) = matching_native(5);
    let revert = |data: String| {
        let mut body = body_for(&request, json!([]));
        body["status"] = json!("reverted");
        body["revert_data"] = json!(data);
        counted(&request, &body)
    };
    assert!(revert("ab".repeat(1_024)));
    assert!(!revert("ab".repeat(1_025)));
    assert!(!revert("AB".into()));
    assert!(!revert("zz".into()));
    assert!(!revert("abc".into()));
}

#[test]
fn the_sentences_the_policy_adds_are_fixed_and_say_what_is_wrong() {
    let request = SignRequest::PersonalMessage {
        signer: SIGNER,
        chain_id: CHAIN,
        message: vec![0xde, 0xad, 0xbe, 0xef, 0x00, 0xff],
    };
    let p = prepared(&request, &[]);
    let line = p
        .summary
        .lines
        .iter()
        .find(|l| l.reason == Some(R::BinaryMessage))
        .unwrap();
    assert_eq!(line.text, "The message is not readable text");
    let line = p
        .summary
        .lines
        .iter()
        .find(|l| l.reason == Some(R::PersonalMessage))
        .unwrap();
    assert!(!line.text.is_empty() && line.text != "xyzzy");
}

// ---- Contract calls and tokens -----------------------------------------------------------------

#[test]
fn every_contract_call_is_caution_even_with_a_clean_verdict() {
    let request = contract_call();
    let body = body_for(&request, json!([]));
    let p = prepared(&request, &[verdict(&body)]);
    assert_eq!(p.outcome, caution(&[R::SpenderUnknown, R::ContractCall]));

    let mut ctx = context();
    ctx.requester = Requester::Dapp {
        domain: "app.example.org".into(),
    };
    let p = run(&request, &[verdict(&body)], &ctx).unwrap();
    assert_eq!(p.outcome, caution(&[R::SpenderUnknown, R::ContractCall]));
}

#[test]
fn contract_creation_is_a_contract_call() {
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, None, 0u64, &[0x60, 0x00], 90_000, 3_000_000_000u64),
    };
    let p = prepared(&request, &[]);
    assert!(reasons(&p).contains(&R::ContractCall));
    assert!(reasons(&p).contains(&R::ContractCreation));
    assert!(p.summary.transaction.unwrap().to.is_none());
}

#[test]
fn transfers_that_are_not_exact_are_contract_calls() {
    let mut padded = transfer_data(BOB, 5);
    padded.push(0);
    let cases = [
        ("trailing byte", padded, 0u64),
        ("value attached", transfer_data(BOB, 5), 1),
    ];
    for (name, data, value) in cases {
        let request = SignRequest::Transaction {
            signer: SIGNER,
            chain_id: CHAIN,
            tx: common::eip1559_tx(CHAIN, Some(USDC), value, &data, 60_000, 3_000_000_000u64),
        };
        let p = prepared(&request, &[]);
        assert!(reasons(&p).contains(&R::ContractCall), "{name}");
        assert!(p.summary.transaction.unwrap().transfer.is_none(), "{name}");
    }
}

#[test]
fn a_transfer_of_an_unlisted_token_raises_unknown_token_outflow() {
    let request = token_send(BOB, 5);
    let body = body_for(&request, json!([erc20_delta(BOB, "-5")]));
    let p = prepared(&request, &[verdict(&body), clean_recipient(BOB)]);
    assert_eq!(p.outcome, caution(&[R::UnknownTokenOutflow]));

    // Known but not on a list is no better.
    let mut ctx = context();
    ctx.assets.push(AssetInfo {
        token: BOB,
        symbol: "ODD".into(),
        decimals: 0,
        listed: false,
    });
    let p = run(&request, &[verdict(&body), clean_recipient(BOB)], &ctx).unwrap();
    assert_eq!(p.outcome, caution(&[R::UnknownTokenOutflow]));
}

#[test]
fn token_amounts_without_readable_metadata_show_only_raw_units() {
    let cases = [
        ("decimals above 36", "USDC", 37),
        ("invisible symbol", "US\u{200b}DC", 6),
        ("empty symbol", "", 6),
    ];
    for (name, symbol, decimals) in cases {
        let mut ctx = context();
        ctx.assets = vec![AssetInfo {
            token: BOB,
            symbol: symbol.into(),
            decimals,
            listed: true,
        }];
        let p = run(&token_send(BOB, 1_500_000), &[], &ctx).unwrap();
        let amount = p.summary.transaction.unwrap().transfer.unwrap().amount;
        assert_eq!(
            (amount.display, amount.raw.as_str()),
            (None, "1500000"),
            "{name}"
        );
    }
    let mut ctx = context();
    ctx.assets = vec![AssetInfo {
        token: BOB,
        symbol: "USDC".into(),
        decimals: 36,
        listed: true,
    }];
    let p = run(&token_send(BOB, 1), &[], &ctx).unwrap();
    let shown = p
        .summary
        .transaction
        .unwrap()
        .transfer
        .unwrap()
        .amount
        .display;
    assert_eq!(
        shown.as_deref(),
        Some(format!("0.{}1 USDC", "0".repeat(35)).as_str())
    );
}

fn approval_body(request: &SignRequest, standard: &str, amount: U256) -> Value {
    let mut body = body_for(request, json!([native_delta("-5")]));
    body["approvals"] = json!([{
        "standard": standard, "token": USDC.to_checksum(None), "spender": BOB.to_checksum(None),
        "token_id": null, "amount": amount.to_string(), "granted": true
    }]);
    body
}

#[test]
fn unlimited_approvals_in_a_simulation_are_marked_at_the_contract_thresholds() {
    let (request, _) = matching_native(5);
    let one = U256::from(1u8);
    for (standard, bits) in [("erc20", 128usize), ("permit2", 128)] {
        for (amount, unlimited) in [(one << bits, true), ((one << bits) - one, false)] {
            let body = approval_body(&request, standard, amount);
            let p = prepared(&request, &[verdict(&body)]);
            assert_eq!(
                p.summary.simulation.unwrap().approvals[0].unlimited,
                unlimited,
                "{standard} {amount}"
            );
        }
    }
}

// ---- Fee and gas ------------------------------------------------------------------------------------

fn send_with(max_fee: u64, gas: u64) -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(BOB), 5u64, &[], gas, max_fee),
    }
}

fn with_head(base_fee: u64, gas_limit: u64) -> SignContext {
    let mut ctx = context();
    ctx.head = Some(ChainHead {
        base_fee_per_gas: U256::from(base_fee),
        gas_limit,
        timestamp: NOW,
    });
    ctx
}

#[test]
fn the_fee_cap_boundary_is_ten_times_base_fee_plus_two_gwei() {
    let limit = BASE_FEE * 10 + 2_000_000_000;
    for (fee, absurd) in [(limit, false), (limit + 1, true)] {
        let ctx = with_head(BASE_FEE, BLOCK_GAS);
        let p = run(&send_with(fee, 21_000), &[], &ctx).unwrap();
        assert_eq!(reasons(&p).contains(&R::FeeAbsurd), absurd, "{fee}");
        assert_eq!(matches!(p.outcome, PolicyOutcome::Blocked { .. }), absurd);
    }
}

#[test]
fn the_gas_limit_boundary_is_the_block_gas_limit() {
    for (gas, absurd) in [(BLOCK_GAS, false), (BLOCK_GAS + 1, true)] {
        let ctx = with_head(BASE_FEE, BLOCK_GAS);
        let p = run(&send_with(3_000_000_000, gas), &[], &ctx).unwrap();
        assert_eq!(reasons(&p).contains(&R::GasLimitAbsurd), absurd, "{gas}");
    }
}

#[test]
fn fee_and_gas_are_judged_against_every_source() {
    let request = send_with(50_000_000_000, 70_000_000);
    // The head is generous; the counted verdict has the real base fee and block limit.
    let body = body_for(&request, json!([native_delta("-5")]));
    let generous_head = with_head(100_000_000_000, 100_000_000);
    let p = run(&request, &[verdict(&body)], &generous_head).unwrap();
    assert!(reasons(&p).contains(&R::FeeAbsurd));
    assert!(reasons(&p).contains(&R::GasLimitAbsurd));
    // And the other way round: the verdict is generous and the head is strict.
    let mut generous = body_for(&request, json!([native_delta("-5")]));
    generous["base_fee_per_gas"] = json!("100000000000");
    generous["block_gas_limit"] = json!("100000000");
    let strict_head = with_head(BASE_FEE, BLOCK_GAS);
    let p = run(&request, &[verdict(&generous)], &strict_head).unwrap();
    assert!(reasons(&p).contains(&R::FeeAbsurd));
    assert!(reasons(&p).contains(&R::GasLimitAbsurd));
}

#[test]
fn a_huge_base_fee_cannot_overflow_the_check() {
    let mut ctx = context();
    ctx.head = Some(ChainHead {
        base_fee_per_gas: U256::MAX,
        gas_limit: u64::MAX,
        timestamp: NOW,
    });
    let p = run(&send_with(1, 21_000), &[], &ctx).unwrap();
    assert!(!reasons(&p).contains(&R::FeeAbsurd));
}

#[test]
fn without_a_source_fee_and_gas_are_not_judged() {
    let p = prepared(&send_with(u64::MAX, u64::MAX), &[]);
    assert!(!reasons(&p).contains(&R::FeeAbsurd));
    assert!(!reasons(&p).contains(&R::GasLimitAbsurd));
}

#[test]
fn fee_cap_and_l1_estimate_are_summarised() {
    let mut ctx = context();
    ctx.l1_fee_estimate = Some(U256::from(1_234u64));
    let p = run(&send_with(3_000_000_000, 21_000), &[], &ctx).unwrap();
    let tx = p.summary.transaction.unwrap();
    assert_eq!(tx.fee_cap.raw, "63000000000000");
    assert_eq!(tx.fee_cap.display.as_deref(), Some("0.000063 ETH"));
    assert_eq!(tx.l1_fee_estimate.unwrap().raw, "1234");
    assert_eq!(
        tx.max_priority_fee_per_gas,
        Some(U256::from(1_000_000_000u64))
    );
    assert_eq!((tx.nonce, tx.gas_limit), (7, 21_000));
    assert_eq!(tx.max_fee_per_gas, U256::from(3_000_000_000u64));
    assert_eq!(tx.value.raw, "5");
    assert_eq!(tx.to, Some(BOB));
}

// ---- Client cautions, risk and context ----------------------------------------------------------------

#[test]
fn client_cautions_can_only_raise_the_outcome() {
    let (request, v) = matching_native(5);
    let mut ctx = context();
    ctx.client_cautions = vec![R::AddressLookalike, R::AddressLookalike, R::UrlInText];
    let p = run(&request, &[v], &ctx).unwrap();
    assert_eq!(p.outcome, caution(&[R::AddressLookalike, R::UrlInText]));
}

#[test]
fn client_cautions_do_not_clear_a_blocked_outcome() {
    let mut ctx = with_head(BASE_FEE, BLOCK_GAS);
    ctx.client_cautions = vec![R::ClipboardMismatch];
    let p = run(&send_with(u64::MAX, 21_000), &[], &ctx).unwrap();
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
    assert!(reasons(&p).contains(&R::FeeAbsurd));
    assert!(reasons(&p).contains(&R::ClipboardMismatch));
}

#[test]
fn a_client_caution_the_app_may_not_raise_is_an_invalid_context() {
    for code in [R::VerdictUnavailable, R::MalformedInput, R::FarExpiry] {
        let mut ctx = context();
        ctx.client_cautions = vec![code];
        assert_eq!(
            run(&native_send(5), &[], &ctx).unwrap_err(),
            SignError::Refused {
                reasons: vec![R::MalformedInput]
            },
            "{code}"
        );
    }
}

#[test]
fn a_spender_the_app_found_to_be_an_eoa_blocks_an_approval_even_offline() {
    // The app reads the code at the spender itself, so this holds with no server verdict.
    let mut ctx = context();
    ctx.client_cautions = vec![R::SpenderIsEoa];
    let p = run(&contract_call(), &[], &ctx).unwrap();
    assert!(reasons(&p).contains(&R::SpenderIsEoa));
    assert!(
        matches!(p.outcome, PolicyOutcome::Blocked { .. }),
        "{:?}",
        p.outcome
    );
}

/// A verdict for a plain send of 5 wei that carries the server's risk findings.
fn risky(reasons: &[&str]) -> (SignRequest, Verdict) {
    let request = native_send(5);
    let body = with_risk(body_for(&request, json!([native_delta("-5")])), reasons);
    let v = verdict(&body);
    (request, v)
}

#[test]
fn a_red_risk_reason_blocks_and_a_caution_one_does_not() {
    let (request, v) = risky(&["spender_is_eoa"]);
    let p = prepared(&request, &[v]);
    assert_eq!(
        p.outcome,
        PolicyOutcome::Blocked {
            reasons: vec![R::SpenderIsEoa]
        }
    );
    let (request, v) = risky(&["spender_young"]);
    let p = prepared(&request, &[v]);
    assert_eq!(p.outcome, caution(&[R::SpenderYoung]));
}

#[test]
fn every_risk_reason_lands_at_its_registry_level() {
    for code in R::ALL {
        let (request, v) = risky(&[code.as_str()]);
        let p = prepared(&request, &[v]);
        match (code.level().blocks(), &p.outcome) {
            (true, PolicyOutcome::Blocked { reasons }) => assert!(reasons.contains(code)),
            (false, PolicyOutcome::Caution { reasons }) => assert!(reasons.contains(code)),
            (_, outcome) => panic!("{code}: {outcome:?}"),
        }
    }
}

#[test]
fn an_intent_mismatch_blocks_and_never_signs() {
    let (request, v) = risky(&["intent_mismatch"]);
    let p = prepared(&request, &[v]);
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
    assert_eq!(
        p.authorise(&p.confirm_digest).unwrap_err(),
        SignError::Blocked {
            reasons: vec![R::IntentMismatch]
        }
    );
}

#[test]
fn risk_reasons_never_lower_the_outcome() {
    // The decoder's own red finding stays, whatever the server says or leaves out.
    let ctx = with_head(BASE_FEE, BLOCK_GAS);
    let request = send_with(u64::MAX, 21_000);
    for reasons in [&[][..], &["spender_young"], &["unknown_token_outflow"]] {
        let body = with_risk(body_for(&request, json!([])), reasons);
        let p = run(&request, &[verdict(&body)], &ctx).unwrap();
        assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
        assert!(self::reasons(&p).contains(&R::FeeAbsurd));
    }
    // Reasons from the server on a transaction that was fine only add reasons.
    let (request, clean) = matching_native(5);
    let (_, noisy) = risky(&["upgradeable_contract"]);
    assert_eq!(prepared(&request, &[clean]).outcome, PolicyOutcome::Allowed);
    assert_eq!(
        prepared(&request, &[noisy]).outcome,
        caution(&[R::UpgradeableContract])
    );
}

#[test]
fn an_unlimited_approval_beside_a_risky_spender_blocks() {
    for spender in ["spender_unknown", "spender_young", "unverified_contract"] {
        let (request, v) = risky(&["unlimited_approval", spender]);
        let p = prepared(&request, &[v]);
        assert!(
            matches!(p.outcome, PolicyOutcome::Blocked { .. }),
            "{spender}"
        );
        assert!(
            p.summary
                .lines
                .iter()
                .any(|l| l.reason == Some(R::UnlimitedApproval)
                    && l.severity == vigil_core::policy::Severity::Red)
        );
    }
    let (request, v) = risky(&["unlimited_approval"]);
    assert!(matches!(
        prepared(&request, &[v]).outcome,
        PolicyOutcome::Caution { .. }
    ));
}

#[test]
fn a_risk_reason_this_build_does_not_know_blocks() {
    let (request, v) = risky(&["a_code_from_the_future"]);
    let p = prepared(&request, &[v]);
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_forged_or_unsigned_verdict_with_risk_reasons_is_unavailable() {
    let request = native_send(5);
    let body = with_risk(
        body_for(&request, json!([native_delta("-5")])),
        &["hack_flag_red"],
    );
    let genuine = verdict(&body);
    // Signed by a key the anchor does not pin.
    let forged = Verdict {
        envelope: vigil_core::signed_response::sign_response(
            &ed25519_dalek::SigningKey::from_bytes(&[8u8; 32]),
            &REQUEST_HASH,
            &header(CHAIN),
            body.to_string().as_bytes(),
        ),
        ..genuine.clone()
    };
    // The body without any signature around it.
    let unsigned = Verdict {
        envelope: body.to_string().into_bytes(),
        ..genuine.clone()
    };
    // A genuine envelope whose body was edited afterwards.
    let mut tampered = genuine.clone();
    if let Some(last) = tampered.envelope.last_mut() {
        *last ^= 1;
    }
    for bad in [forged, unsigned, tampered] {
        assert!(unavailable(&request, &[bad]));
    }
    assert!(matches!(
        prepared(&request, &[genuine]).outcome,
        PolicyOutcome::Blocked { .. }
    ));
}

#[test]
fn a_body_without_risk_reasons_or_with_too_many_does_not_count() {
    let request = native_send(5);
    let mut body = body_for(&request, json!([native_delta("-5")]));
    body.as_object_mut().unwrap().remove("risk_reasons");
    assert!(unavailable(&request, &[verdict(&body)]));
    let many = vec!["spender_young"; 33];
    let body = with_risk(body_for(&request, json!([native_delta("-5")])), &many);
    assert!(unavailable(&request, &[verdict(&body)]));
}

#[test]
fn the_context_is_validated() {
    let mut ctx = context();
    ctx.assets = vec![ctx.assets[0].clone(); 65];
    assert!(run(&native_send(5), &[], &ctx).is_err());
    ctx.assets.truncate(64);
    assert!(run(&native_send(5), &[], &ctx).is_ok());

    let long = "a".repeat(254);
    let bad = [
        "",
        "App.example.org",
        "a..b",
        ".a.b",
        "a.b.",
        "-a.b",
        "a b.org",
        "caf\u{e9}.org",
        long.as_str(),
    ];
    for domain in bad {
        let mut ctx = context();
        ctx.requester = Requester::Dapp {
            domain: domain.into(),
        };
        assert!(run(&native_send(5), &[], &ctx).is_err(), "{domain:?}");
    }
    let longest = "a".repeat(253);
    for domain in [
        "a",
        "xn--exmple-4nf.org",
        "app.example.org",
        longest.as_str(),
    ] {
        let mut ctx = context();
        ctx.requester = Requester::Dapp {
            domain: domain.into(),
        };
        assert!(run(&native_send(5), &[], &ctx).is_ok(), "{domain:?}");
    }
}

// ---- Decoder findings and refusals ----------------------------------------------------------------------------

#[test]
fn unreadable_transactions_are_refused_outright() {
    for tx in [vec![], vec![0x02], vec![0xff; 40], vec![0u8; 200_000]] {
        let request = SignRequest::Transaction {
            signer: SIGNER,
            chain_id: CHAIN,
            tx,
        };
        let SignError::Refused { reasons } = run(&request, &[], &context()).unwrap_err() else {
            panic!("not refused")
        };
        assert!(reasons.contains(&R::MalformedInput) || reasons.contains(&R::InputTooLarge));
    }
}

#[test]
fn a_transaction_for_another_chain_is_blocked_with_its_details() {
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(1, Some(BOB), 5u64, &[], 21_000, 3_000_000_000u64),
    };
    let p = prepared(&request, &[]);
    assert!(
        matches!(&p.outcome, PolicyOutcome::Blocked { reasons } if reasons.contains(&R::ChainIdMismatch))
    );
    assert!(p.summary.transaction.is_some());
    assert!(
        p.summary
            .lines
            .iter()
            .any(|l| l.reason == Some(R::ChainIdMismatch))
    );
    assert_eq!(
        p.authorise(&p.confirm_digest).unwrap_err(),
        SignError::Refused {
            reasons: vec![R::ChainIdMismatch]
        }
    );
}

#[test]
fn a_legacy_transaction_without_a_chain_id_is_blocked() {
    let tx = common::rlp_list(&[
        common::rlp_u(0u64),
        common::rlp_u(1_000_000_000u64),
        common::rlp_u(21_000u64),
        common::rlp_bytes(BOB.as_slice()),
        common::rlp_u(5u64),
        common::rlp_bytes(&[]),
    ]);
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx,
    };
    let p = prepared(&request, &[]);
    assert_eq!(reasons(&p)[0], R::PreEip155);
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
    assert!(p.summary.transaction.is_none());
}

#[test]
fn an_unknown_chain_is_blocked() {
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: 999,
        tx: common::eip1559_tx(999, Some(BOB), 5u64, &[], 21_000, 3_000_000_000u64),
    };
    let p = prepared(&request, &[]);
    assert_eq!(p.summary.chain_name, "Unknown network");
    assert!(
        matches!(&p.outcome, PolicyOutcome::Blocked { reasons } if reasons.contains(&R::UnknownChain))
    );
    assert_eq!(p.summary.transaction.unwrap().value.display, None);
}

#[test]
fn supported_chains_are_named() {
    let named = [
        (1u64, "Ethereum"),
        (8_453, "Base"),
        (42_161, "Arbitrum One"),
        (10, "OP Mainnet"),
        (137, "Polygon"),
        (11_155_111, "Sepolia"),
        (84_532, "Base Sepolia"),
        (421_614, "Arbitrum Sepolia"),
        (11_155_420, "OP Sepolia"),
        (80_002, "Polygon Amoy"),
    ];
    for (id, name) in named {
        let request = SignRequest::Transaction {
            signer: SIGNER,
            chain_id: id,
            tx: common::eip1559_tx(id, Some(BOB), 10u64.pow(18), &[], 21_000, 3_000_000_000u64),
        };
        let p = prepared(&request, &[]);
        assert_eq!(p.summary.chain_name, name);
        assert!(!reasons(&p).contains(&R::UnknownChain), "{name}");
        let symbol = if id == 137 || id == 80_002 {
            "POL"
        } else {
            "ETH"
        };
        let shown = p.summary.transaction.unwrap().value.display;
        assert_eq!(shown, Some(format!("1 {symbol}")), "{name}");
    }
}

#[test]
fn a_plain_message_is_caution_personal_message() {
    let request = SignRequest::PersonalMessage {
        signer: SIGNER,
        chain_id: CHAIN,
        message: b"Sign in to Example".to_vec(),
    };
    let p = prepared(&request, &[]);
    assert_eq!(p.outcome, caution(&[R::PersonalMessage]));
    assert_eq!(p.summary.message.as_deref(), Some("Sign in to Example"));
    assert!(p.summary.transaction.is_none() && p.summary.simulation.is_none());
}

#[test]
fn a_verdict_is_never_used_for_a_message() {
    let (_, v) = matching_native(5);
    let request = SignRequest::PersonalMessage {
        signer: SIGNER,
        chain_id: CHAIN,
        message: b"hello there".to_vec(),
    };
    let p = prepared(&request, &[v]);
    assert!(p.summary.simulation.is_none());
    assert_eq!(p.outcome, caution(&[R::PersonalMessage]));
}

#[test]
fn hidden_characters_in_a_message_are_flagged_and_shown() {
    let request = SignRequest::PersonalMessage {
        signer: SIGNER,
        chain_id: CHAIN,
        message: "pay\u{202e}txt".as_bytes().to_vec(),
    };
    let p = prepared(&request, &[]);
    assert_eq!(
        p.outcome,
        caution(&[R::ControlCharacters, R::PersonalMessage])
    );
    assert!(p.summary.message.unwrap().contains("\\u{202E}"));
}

#[test]
fn refused_messages_are_blocked_without_text() {
    let cases: [(&[u8], R); 4] = [
        (b"", R::EmptyMessage),
        (&[0xff, 0xfe, 0x00], R::BinaryMessage),
        (&[0x11; 32], R::HashShapedMessage),
        (b"0x1234567890abcdef1234", R::HashShapedMessage),
    ];
    for (message, reason) in cases {
        let request = SignRequest::PersonalMessage {
            signer: SIGNER,
            chain_id: CHAIN,
            message: message.to_vec(),
        };
        let p = prepared(&request, &[]);
        assert!(reasons(&p).contains(&reason), "{reason}");
        assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
        assert!(p.summary.message.is_none());
    }
}

fn permit_json(chain: u64) -> Vec<u8> {
    common::json_fixture("eip2612_permit.json")
        .replace("\"chainId\": 1,", &format!("\"chainId\": {chain},"))
        .replace(&common::VITALIK.to_string(), &ALICE.to_string())
        .into_bytes()
}

#[test]
fn typed_data_the_decoder_refuses_still_gets_a_sheet() {
    let garbage = SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: b"{\"types\":".to_vec(),
    };
    assert!(matches!(
        run(&garbage, &[], &context()).unwrap_err(),
        SignError::Refused { .. }
    ));
    // The fixture is for chain 1 while the request is for Sepolia.
    let request = SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: permit_json(1),
    };
    let p = prepared(&request, &[]);
    assert!(reasons(&p).contains(&R::DomainChainMismatch));
    assert!(!p.summary.lines.is_empty());
}

#[test]
fn far_expiry_in_typed_data_is_judged_against_the_callers_now() {
    let request = SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: permit_json(CHAIN),
    };
    // The fixture's deadline is 2030-01-01; NOW is December 2026.
    assert!(reasons(&prepared(&request, &[])).contains(&R::FarExpiry));
}

#[test]
fn every_reason_in_the_outcome_has_a_line() {
    let mut ctx = with_head(BASE_FEE, BLOCK_GAS);
    ctx.client_cautions = vec![R::SourcesDisagree];
    let request = send_with(u64::MAX, 21_000);
    let body = with_risk(body_for(&request, json!([])), &["hack_flag_red"]);
    let p = run(&request, &[verdict(&body)], &ctx).unwrap();
    let PolicyOutcome::Blocked { reasons } = &p.outcome else {
        panic!("not blocked")
    };
    for reason in reasons {
        let line = p.summary.lines.iter().find(|l| l.reason == Some(*reason));
        assert!(line.is_some_and(|l| !l.text.is_empty()), "{reason}");
    }
    // Most severe first.
    assert_eq!(reasons[0].level(), vigil_core::reason::Level::Red);
}

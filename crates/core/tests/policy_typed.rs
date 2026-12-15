#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Typed-data signing through the policy: it is signable after a deliberate confirmation,
//! and a grant to a spender nobody vouched for is not.

mod common;
mod policy_support;

use alloy_primitives::Address;
use common::{transfer_data, uniswap_multicall};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::policy::{
    PolicyOutcome, Prepared, ReasonCode as R, SignError, SignRequest, Verdict,
};

fn permit(value: &str, deadline: u64) -> Value {
    let mut v: Value = serde_json::from_str(&common::json_fixture("eip2612_permit.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN);
    v["message"]["owner"] = json!(ALICE.to_string());
    v["message"]["spender"] = json!(BOB.to_string());
    v["message"]["value"] = json!(value);
    v["message"]["deadline"] = json!(deadline.to_string());
    v
}

fn request(v: &Value) -> SignRequest {
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

/// What the server's risk engine returns about one address.
fn risk_body(address: Address, role: &str, reasons: &[&str]) -> Value {
    json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": address.to_checksum(None),
        "role": role,
        "level": "caution",
        "kind": "contract",
        "reasons": reasons,
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    })
}

fn spender_verdict(reasons: &[&str]) -> Verdict {
    verdict(&risk_body(BOB, "spender", reasons))
}

fn prepare_with(v: &Value, verdicts: &[Verdict]) -> Prepared {
    run(&request(v), verdicts, &context()).unwrap()
}

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn near() -> u64 {
    NOW + 3_600
}

#[test]
fn an_exact_short_permit_with_a_clean_verdict_is_signable_after_confirmation() {
    let v = permit("1000000", near());
    let verdict = spender_verdict(&[]);
    let p = prepare_with(&v, &[verdict]);
    assert!(
        matches!(p.outcome, PolicyOutcome::Caution { .. }),
        "{:?}",
        p.outcome
    );
    assert!(!reasons(&p).contains(&R::TypedDataDisabled));
    p.authorise(&p.confirm_digest).unwrap();
    assert_eq!(
        p.authorise(&[0; 32]).unwrap_err(),
        SignError::ConfirmationInvalid
    );
}

#[test]
fn without_a_verdict_the_spender_counts_as_unknown() {
    let v = permit("1000000", near());
    let p = prepare_with(&v, &[]);
    assert!(reasons(&p).contains(&R::SpenderUnknown));
    assert!(
        matches!(p.outcome, PolicyOutcome::Blocked { .. }),
        "{:?}",
        p.outcome
    );
    let line = p
        .summary
        .lines
        .iter()
        .find(|l| l.reason == Some(R::SpenderUnknown))
        .unwrap();
    assert_eq!(line.severity, vigil_core::policy::Severity::Red);
}

#[test]
fn an_exact_permit_to_a_spender_the_server_could_not_establish_is_red() {
    for reason in ["spender_unknown", "spender_young", "unverified_contract"] {
        let p = prepare_with(&permit("1000000", near()), &[spender_verdict(&[reason])]);
        assert!(
            matches!(p.outcome, PolicyOutcome::Blocked { .. }),
            "{reason}: {:?}",
            p.outcome
        );
    }
}

#[test]
fn an_unlimited_permit_to_an_unknown_spender_is_red() {
    let v = permit(&format!("0x{}", "ff".repeat(32)), near());
    let verdict = spender_verdict(&["spender_unknown"]);
    let p = prepare_with(&v, &[verdict]);
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
    let line = p
        .summary
        .lines
        .iter()
        .find(|l| l.reason == Some(R::UnlimitedApproval))
        .unwrap();
    assert_eq!(line.severity, vigil_core::policy::Severity::Red);
    assert!(matches!(
        p.authorise(&p.confirm_digest).unwrap_err(),
        SignError::Blocked { .. }
    ));
}

#[test]
fn a_far_expiry_for_an_unknown_spender_is_red() {
    let v = permit("1000000", NOW + 400 * 86_400);
    let verdict = spender_verdict(&["spender_young"]);
    let p = prepare_with(&v, &[verdict]);
    assert!(reasons(&p).contains(&R::FarExpiry));
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_far_expiry_for_a_vouched_spender_stays_a_caution() {
    let v = permit("1000000", NOW + 400 * 86_400);
    let verdict = spender_verdict(&[]);
    let p = prepare_with(&v, &[verdict]);
    assert!(reasons(&p).contains(&R::FarExpiry));
    assert!(matches!(p.outcome, PolicyOutcome::Caution { .. }));
}

#[test]
fn an_unlimited_or_long_permit_with_no_verdict_is_red() {
    for v in [
        permit(&format!("0x{}", "ff".repeat(32)), near()),
        permit("1000000", NOW + 400 * 86_400),
    ] {
        let p = prepare_with(&v, &[]);
        assert!(
            matches!(p.outcome, PolicyOutcome::Blocked { .. }),
            "{:?}",
            p.outcome
        );
    }
}

#[test]
fn a_verdict_about_another_address_or_role_does_not_count() {
    let v = permit(&format!("0x{}", "ff".repeat(32)), near());
    for other in [
        verdict(&risk_body(ALICE, "spender", &[])),
        verdict(&risk_body(BOB, "target", &[])),
    ] {
        let p = prepare_with(&v, &[other]);
        assert!(reasons(&p).contains(&R::SpenderUnknown));
        assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
    }
}

#[test]
fn two_verdicts_for_one_address_and_role_void_each_other() {
    let v = permit("1000000", near());
    let p = prepare_with(
        &v,
        &[spender_verdict(&[]), spender_verdict(&["hack_flag_red"])],
    );
    assert!(reasons(&p).contains(&R::SpenderUnknown));
    assert!(!reasons(&p).contains(&R::HackFlagRed));
}

#[test]
fn a_verdict_for_another_chain_does_not_count() {
    let v = permit("1000000", near());
    let mut body = risk_body(BOB, "spender", &[]);
    body["chain_id"] = json!("1");
    let p = prepare_with(&v, &[verdict(&body)]);
    assert!(reasons(&p).contains(&R::SpenderUnknown));
}

#[test]
fn a_body_that_is_not_a_risk_body_does_not_count() {
    let v = permit("1000000", near());
    let mut body = risk_body(BOB, "spender", &[]);
    body["verdict"] = json!("simulation");
    let p = prepare_with(&v, &[verdict(&body)]);
    assert!(reasons(&p).contains(&R::SpenderUnknown));
}

#[test]
fn reasons_from_a_counted_verdict_join_the_sheet() {
    let v = permit("1000000", near());
    let p = prepare_with(&v, &[spender_verdict(&["spender_is_eoa"])]);
    assert!(reasons(&p).contains(&R::SpenderIsEoa));
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_request_the_decoder_does_not_know_never_signs() {
    let mut v = permit("1", near());
    v["primaryType"] = json!("Mystery");
    v["types"]["Mystery"] = v["types"]["Permit"].clone();
    let p = prepare_with(&v, &[]);
    assert!(reasons(&p).contains(&R::UnsupportedTypedData));
    assert!(matches!(
        p.authorise(&p.confirm_digest).unwrap_err(),
        SignError::Refused { .. }
    ));
}

#[test]
fn a_domain_for_another_chain_never_signs() {
    let mut v = permit("1", near());
    v["domain"]["chainId"] = json!(1);
    let p = prepare_with(&v, &[]);
    assert!(reasons(&p).contains(&R::DomainChainMismatch));
    assert!(matches!(
        p.authorise(&p.confirm_digest).unwrap_err(),
        SignError::Refused { .. }
    ));
}

#[test]
fn the_digest_names_the_exact_json() {
    let a = permit("1000000", near());
    let b = permit("1000001", near());
    assert_ne!(
        prepare_with(&a, &[]).confirm_digest,
        prepare_with(&b, &[]).confirm_digest
    );
}

#[test]
fn a_permit_for_a_listed_token_raises_no_contract_reason() {
    let mut v = permit("1000000", near());
    v["domain"]["verifyingContract"] = json!(USDC.to_string());
    let p = prepare_with(&v, &[spender_verdict(&[])]);
    let found = reasons(&p);
    assert!(!found.contains(&R::UnknownVerifyingContract));
    assert!(!found.contains(&R::VerifyingContractLookalike));
}

#[test]
fn a_permit_for_a_token_nobody_listed_is_a_caution() {
    let mut v = permit("1000000", near());
    v["domain"]["verifyingContract"] = json!("0x00000000000000000000000000000000000C0FFE");
    let p = prepare_with(&v, &[spender_verdict(&[])]);
    assert!(reasons(&p).contains(&R::UnknownVerifyingContract));
    assert!(matches!(p.outcome, PolicyOutcome::Caution { .. }));
}

#[test]
fn a_permit_for_an_address_imitating_permit2_is_red() {
    let mut v = permit("1000000", near());
    v["domain"]["verifyingContract"] = json!("0x000000000022D473030F116dDEE9F6B43aC78BA4");
    let p = prepare_with(&v, &[spender_verdict(&[])]);
    assert!(reasons(&p).contains(&R::VerifyingContractLookalike));
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

fn recipient_verdict(role: &str, reasons: &[&str]) -> Verdict {
    verdict(&risk_body(BOB, role, reasons))
}

fn token_send_with(verdicts: &[Verdict]) -> Prepared {
    run(&token_send(USDC, 5), verdicts, &context()).unwrap()
}

#[test]
fn a_red_verdict_about_a_transfer_recipient_blocks() {
    let p = token_send_with(&[recipient_verdict("recipient", &["hack_flag_red"])]);
    assert!(reasons(&p).contains(&R::HackFlagRed));
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_recipient_verdict_about_a_nested_transfer_counts() {
    let nested = uniswap_multicall(&[transfer_data(BOB, 5)]);
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(USDC), 0u64, &nested, 90_000, 3_000_000_000u64),
    };
    let verdicts = [recipient_verdict("recipient", &["hack_flag_red"])];
    let p = run(&request, &verdicts, &context()).unwrap();
    assert!(reasons(&p).contains(&R::HackFlagRed));
}

#[test]
fn a_target_verdict_about_the_called_contract_still_raises_its_reasons() {
    let body = risk_body(USDC, "target", &["recipient_is_contract"]);
    let p = run_unasked(&token_send(USDC, 5), &[verdict(&body)], &context()).unwrap();
    assert!(reasons(&p).contains(&R::RecipientIsContract));
}

#[test]
fn a_spender_verdict_about_a_transfer_recipient_is_not_counted() {
    let p = token_send_with(&[recipient_verdict("spender", &["hack_flag_red"])]);
    assert!(!reasons(&p).contains(&R::HackFlagRed));
}

#[test]
fn a_verifying_contract_without_a_counted_verdict_leaves_the_check_incomplete() {
    let v = permit("1000000", near());
    let token = v["domain"]["verifyingContract"]
        .as_str()
        .unwrap()
        .to_owned();
    let without = prepare_with(&v, &[spender_verdict(&[])]);
    assert!(reasons(&without).contains(&R::RiskIncomplete));
    let target = risk_body(token.parse().unwrap(), "target", &[]);
    let with = prepare_with(&v, &[spender_verdict(&[]), verdict(&target)]);
    assert!(!reasons(&with).contains(&R::RiskIncomplete));
}

#[test]
fn a_site_cannot_ask_to_sign_for_this_installs_own_vault() {
    use vigil_core::policy::VaultRef;
    let safe = Address::from([0x5a; 20]);
    let mut v = permit("1000000", near());
    v["domain"]["verifyingContract"] = json!(safe.to_checksum(None));
    let mut context = context();
    let unpaired = run(&request(&v), &[], &context).unwrap();
    assert!(!reasons(&unpaired).contains(&R::VaultRequestExternal));
    context.vaults = vec![VaultRef {
        role: vigil_core::policy::VaultRole::Owner,
        chain_id: CHAIN,
        safe,
        delay: Address::from([0x5b; 20]),
        canceller: Address::from([0x5c; 20]),
        guardian: Address::from([0x5d; 20]),
        owner: Address::from([0x5e; 20]),
    }];
    let paired = run(&request(&v), &[], &context);
    let refused = match paired {
        Err(SignError::Refused { reasons }) => reasons,
        Ok(prepared) => {
            assert!(prepared.authorise(&prepared.confirm_digest).is_err());
            reasons(&prepared)
        }
        Err(other) => panic!("{other:?}"),
    };
    assert!(refused.contains(&R::VaultRequestExternal));
}

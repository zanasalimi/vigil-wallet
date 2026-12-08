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

/// What the server's risk engine returns for typed data: a simulation-shaped body bound to
/// the request, with the reasons it found about the spender.
fn risk_verdict(request: &SignRequest, reasons: &[&str]) -> Verdict {
    verdict(&with_risk(body_for(request, json!([])), reasons))
}

fn prepare_with(v: &Value, verdicts: &[Verdict]) -> Prepared {
    run(&request(v), verdicts, &context()).unwrap()
}

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons } | PolicyOutcome::Blocked { reasons } => reasons.clone(),
    }
}

fn near() -> u64 {
    NOW + 3_600
}

#[test]
fn an_exact_short_permit_with_a_clean_verdict_is_signable_after_confirmation() {
    let v = permit("1000000", near());
    let verdict = risk_verdict(&request(&v), &[]);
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
fn without_a_verdict_the_sheet_says_the_spender_could_not_be_checked() {
    let v = permit("1000000", near());
    let p = prepare_with(&v, &[]);
    assert!(matches!(p.outcome, PolicyOutcome::Caution { .. }));
    assert!(reasons(&p).contains(&R::VerdictUnavailable));
    p.authorise(&p.confirm_digest).unwrap();
}

#[test]
fn an_unlimited_permit_to_an_unknown_spender_is_red() {
    let v = permit(&format!("0x{}", "ff".repeat(32)), near());
    let verdict = risk_verdict(&request(&v), &["spender_unknown"]);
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
    let verdict = risk_verdict(&request(&v), &["spender_young"]);
    let p = prepare_with(&v, &[verdict]);
    assert!(reasons(&p).contains(&R::FarExpiry));
    assert!(matches!(p.outcome, PolicyOutcome::Blocked { .. }));
}

#[test]
fn a_far_expiry_for_a_vouched_spender_stays_a_caution() {
    let v = permit("1000000", NOW + 400 * 86_400);
    let verdict = risk_verdict(&request(&v), &[]);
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
fn a_verdict_for_another_request_does_not_count() {
    let v = permit(&format!("0x{}", "ff".repeat(32)), near());
    let other = permit("5", near());
    let stale = risk_verdict(&request(&other), &[]);
    let p = prepare_with(&v, &[stale]);
    assert!(reasons(&p).contains(&R::VerdictUnavailable));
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

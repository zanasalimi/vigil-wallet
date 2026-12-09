#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "test code asserts by panicking"
)]

//! A permit expiry is far when it lies more than 30 days after `now`; exactly 30 days is not.

mod common;

use alloy_primitives::U256;
use common::*;
use serde_json::{Value, json};
use vigil_core::decode::{
    DecodeContext, ReasonCode, Summary, SummaryKind, decode_calldata, decode_typed_data,
    describe_call, selectors as s,
};

const THIRTY_DAYS: u64 = 2_592_000;

fn ctx_at(now: u64) -> DecodeContext<'static> {
    DecodeContext { now, ..ctx(1) }
}

fn typed(path: &str, deadline: impl ToString, now: u64) -> Summary {
    let mut v: Value = serde_json::from_str(&json_fixture(path)).unwrap();
    match path {
        "eip2612_permit.json" => v["message"]["deadline"] = json!(deadline.to_string()),
        _ => v["message"]["sigDeadline"] = json!(deadline.to_string()),
    }
    decode_typed_data(&ctx_at(now), v.to_string().as_bytes()).unwrap()
}

fn far(summary: &Summary) -> bool {
    summary.reasons().contains(&ReasonCode::FarExpiry)
}

#[test]
fn eip2612_deadline_boundary() {
    for (deadline, flagged) in [
        (NOW - 1, false),
        (NOW, false),
        (NOW + THIRTY_DAYS - 1, false),
        (NOW + THIRTY_DAYS, false),
        (NOW + THIRTY_DAYS + 1, true),
        (u64::MAX, true),
    ] {
        assert_eq!(
            far(&typed("eip2612_permit.json", deadline, NOW)),
            flagged,
            "{deadline}"
        );
    }
}

#[test]
fn deadline_far_beyond_u64_is_flagged() {
    let huge = U256::MAX;
    assert!(far(&typed("eip2612_permit.json", huge, NOW)));
}

#[test]
fn the_same_deadline_depends_on_now() {
    let deadline = NOW + THIRTY_DAYS - 100;
    assert!(!far(&typed("eip2612_permit.json", deadline, NOW)));
    assert!(far(&typed(
        "eip2612_permit.json",
        deadline,
        NOW - 90 * 86_400
    )));
}

#[test]
fn permit2_signature_deadline_boundary() {
    for (deadline, flagged) in [(NOW + THIRTY_DAYS, false), (NOW + THIRTY_DAYS + 1, true)] {
        let mut v: Value = serde_json::from_str(&json_fixture("permit2_single.json")).unwrap();
        v["message"]["details"]["expiration"] = json!(NOW.to_string());
        v["message"]["sigDeadline"] = json!(deadline.to_string());
        let summary = decode_typed_data(&ctx_at(NOW), v.to_string().as_bytes()).unwrap();
        assert_eq!(far(&summary), flagged, "{deadline}");
    }
}

#[test]
fn permit2_expiration_boundary_in_typed_data() {
    for (expiration, flagged) in [(NOW + THIRTY_DAYS, false), (NOW + THIRTY_DAYS + 1, true)] {
        let mut v: Value = serde_json::from_str(&json_fixture("permit2_single.json")).unwrap();
        v["message"]["sigDeadline"] = json!(NOW.to_string());
        v["message"]["details"]["expiration"] = json!(expiration.to_string());
        let summary = decode_typed_data(&ctx_at(NOW), v.to_string().as_bytes()).unwrap();
        assert_eq!(far(&summary), flagged, "{expiration}");
    }
}

fn describe_at(now: u64, data: &[u8]) -> Summary {
    let mut summary = Summary::new(SummaryKind::Transaction);
    describe_call(&ctx_at(now), &decode_calldata(data), None, &mut summary);
    summary
}

fn permit2_approve(expiration: u64) -> Vec<u8> {
    call(
        s::PERMIT2_APPROVE,
        &[
            word_addr(USDC),
            word_addr(ROUTER),
            word_u(1_000u64),
            word_u(expiration),
        ],
    )
}

#[test]
fn permit2_approve_calldata_boundary() {
    for (expiration, flagged) in [
        (NOW + THIRTY_DAYS, false),
        (NOW + THIRTY_DAYS + 1, true),
        ((1u64 << 48) - 1, true),
    ] {
        assert_eq!(
            far(&describe_at(NOW, &permit2_approve(expiration))),
            flagged,
            "{expiration}"
        );
    }
}

// Far beyond any real calendar the sheet says there is no expiry, in words, and the far-expiry
// reason stays: a raw 78-digit number reads as noise and hides that the grant never lapses.
#[test]
fn a_deadline_no_calendar_reaches_reads_as_never_expiring() {
    for deadline in [
        U256::MAX,
        U256::from((1u64 << 48) - 1),
        U256::from(32_503_680_001u64),
    ] {
        let summary = typed("eip2612_permit.json", deadline, NOW);
        assert!(
            texts(&summary).contains("This signature never expires"),
            "{deadline}"
        );
        assert!(!texts(&summary).contains("unix time"), "{deadline}");
        assert!(far(&summary), "{deadline}");
    }
}

#[test]
fn a_real_far_deadline_still_shows_its_date() {
    let summary = typed("eip2612_permit.json", 32_503_680_000u64, NOW);
    assert!(texts(&summary).contains("valid until unix time 32503680000"));
}

#[test]
fn permit2_that_never_expires_says_so_for_the_allowance_and_the_signature() {
    let mut v: Value = serde_json::from_str(&json_fixture("permit2_single.json")).unwrap();
    v["message"]["details"]["expiration"] = json!(((1u64 << 48) - 1).to_string());
    v["message"]["sigDeadline"] = json!(U256::MAX.to_string());
    let summary = decode_typed_data(&ctx_at(NOW), v.to_string().as_bytes()).unwrap();
    assert!(texts(&summary).contains("The allowance never expires"));
    assert!(texts(&summary).contains("This signature never expires"));
    assert!(!texts(&summary).contains("unix time"));
}

#[test]
fn a_permit2_call_with_no_deadline_says_so_in_words() {
    let mut data = call(
        s::PERMIT2_PERMIT_SINGLE,
        &[
            word_addr(VITALIK),
            word_addr(USDC),
            word_u(5u64),
            word_u((1u64 << 48) - 1),
            word_u(0u64),
            word_addr(ROUTER),
            word_u(U256::MAX),
            word_u(256u64),
        ],
    );
    data.extend(abi_bytes(&[0xaa; 65]));
    let summary = describe_at(NOW, &data);
    assert!(texts(&summary).contains("signature never expires"));
    assert!(texts(&summary).contains("with no expiry"));
    assert!(!texts(&summary).contains("until unix"));
}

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
    let mut summary = Summary {
        kind: SummaryKind::Transaction,
        items: vec![],
    };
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

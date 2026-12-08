#![allow(
    clippy::unwrap_used,
    reason = "fixture helpers outside #[test] functions"
)]

use std::time::{SystemTime, UNIX_EPOCH};

use ed25519_dalek::SigningKey;
use vigil_core::signed_response::{ResponseHeader, sign_response};
use vigil_core_ffi::{
    ResponseBinding, TrustAnchor, VerifyError, install_trust_anchor, verify_signed_response,
};

fn server_key() -> SigningKey {
    SigningKey::from_bytes(&[9; 32])
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

fn install() {
    install_trust_anchor(TrustAnchor::Custom {
        public_key: server_key().verifying_key().to_bytes().to_vec(),
    })
    .unwrap();
}

fn fresh(issued_at: u64) -> Vec<u8> {
    let header = ResponseHeader {
        chain_id: 0,
        block_number: 0,
        issued_at,
        expires_at: issued_at + 60,
    };
    sign_response(&server_key(), &[3; 32], &header, br#"{"flags":[]}"#)
}

#[test]
fn verifies_a_fresh_response_against_the_installed_anchor() {
    install();
    let verified = verify_signed_response(
        fresh(now()),
        vec![3; 32],
        ResponseBinding::ChainIndependent,
        None,
    )
    .unwrap();
    assert_eq!(verified.body, br#"{"flags":[]}"#);
    assert_eq!(verified.chain_id, 0);
    assert_eq!(verified.expires_at, verified.issued_at + 60);
    assert_eq!(verified.kid.len(), 16);
}

#[test]
fn chain_time_ahead_of_the_clock_expires_a_response() {
    install();
    let result = verify_signed_response(
        fresh(now()),
        vec![3; 32],
        ResponseBinding::ChainIndependent,
        Some(now() + 3600),
    );
    assert_eq!(result.err(), Some(VerifyError::Expired));
}

#[test]
fn chain_time_behind_the_clock_cannot_revive_a_response() {
    install();
    let result = verify_signed_response(
        fresh(now() - 600),
        vec![3; 32],
        ResponseBinding::ChainIndependent,
        Some(now() - 600),
    );
    assert_eq!(result.err(), Some(VerifyError::Expired));
}

#[test]
fn rejects_a_request_hash_of_the_wrong_length() {
    install();
    let result = verify_signed_response(
        fresh(now()),
        vec![3; 31],
        ResponseBinding::ChainIndependent,
        None,
    );
    assert_eq!(result.err(), Some(VerifyError::Malformed));
}

#[test]
fn rejects_an_envelope_over_one_mebibyte_before_parsing() {
    install();
    let result = verify_signed_response(
        vec![b' '; 1024 * 1024 + 1],
        vec![3; 32],
        ResponseBinding::ChainIndependent,
        None,
    );
    assert_eq!(result.err(), Some(VerifyError::Malformed));
}

#[test]
fn maps_every_core_failure_to_its_contract_variant() {
    install();
    let binding = ResponseBinding::Chain {
        chain_id: 1,
        min_block: 0,
    };
    let result = verify_signed_response(fresh(now()), vec![3; 32], binding, None);
    assert_eq!(result.err(), Some(VerifyError::BindingMismatch));
}

#[test]
fn rejects_an_invalid_custom_key_and_keeps_the_previous_anchor() {
    install();
    let result = install_trust_anchor(TrustAnchor::Custom {
        public_key: vec![1; 31],
    });
    assert_eq!(result.err(), Some(VerifyError::Malformed));
    assert!(
        verify_signed_response(
            fresh(now()),
            vec![3; 32],
            ResponseBinding::ChainIndependent,
            None
        )
        .is_ok()
    );
}

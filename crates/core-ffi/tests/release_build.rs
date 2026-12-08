//! A release build has no development key. These tests only mean something without the
//! `dev-fixtures` feature, so the release gate runs them with `--features signer`.
#![cfg(not(feature = "dev-fixtures"))]

use vigil_core_ffi::{TrustAnchor, dev_fixtures, install_trust_anchor, verify_signed_response};

#[test]
fn offers_no_development_fixtures() {
    assert!(dev_fixtures().is_empty());
}

#[test]
fn bundled_anchor_rejects_every_response() {
    install_trust_anchor(TrustAnchor::Bundled).unwrap();
    let result = verify_signed_response(b"{\"v\":1}".to_vec(), vec![0; 32], binding(), None);
    assert!(result.is_err());
}

fn binding() -> vigil_core_ffi::ResponseBinding {
    vigil_core_ffi::ResponseBinding::Chain {
        chain_id: 1,
        min_block: 0,
    }
}

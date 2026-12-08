use vigil_core_ffi::{ResponseBinding, VerifyError, verify_signed_response};

// Runs in its own process, so nothing has installed a trust anchor yet.
#[test]
fn verification_fails_closed_before_native_code_installs_an_anchor() {
    let result = verify_signed_response(
        b"{}".to_vec(),
        vec![0; 32],
        ResponseBinding::ChainIndependent,
        None,
    );
    assert_eq!(result.err(), Some(VerifyError::NoTrustAnchor));
}

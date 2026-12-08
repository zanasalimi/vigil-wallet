use vigil_core_ffi::{
    TrustAnchor, VerifyError, dev_fixtures, install_trust_anchor, verify_signed_response,
};

#[test]
fn each_development_fixture_produces_its_named_outcome() {
    install_trust_anchor(TrustAnchor::Bundled).unwrap();
    let outcomes: Vec<(String, Option<VerifyError>)> = dev_fixtures()
        .into_iter()
        .map(|fixture| {
            let result = verify_signed_response(
                fixture.envelope,
                fixture.request_hash,
                fixture.binding,
                None,
            );
            (fixture.name, result.err())
        })
        .collect();
    let expected = [
        ("Valid response", None),
        ("Tampered body", Some(VerifyError::BadSignature)),
        ("Answer to another request", Some(VerifyError::BadSignature)),
        ("Untrusted key", Some(VerifyError::UnknownKey)),
        ("Unsupported version", Some(VerifyError::UnsupportedVersion)),
        ("Another chain", Some(VerifyError::BindingMismatch)),
        ("Stale block", Some(VerifyError::StaleBlock)),
        ("Validity too long", Some(VerifyError::ValidityTooLong)),
        ("Issued in the future", Some(VerifyError::NotYetValid)),
        ("Expired", Some(VerifyError::Expired)),
        ("Not an envelope", Some(VerifyError::Malformed)),
    ]
    .map(|(name, error)| (name.to_owned(), error));
    assert_eq!(outcomes, expected);
}

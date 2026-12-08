#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "fixture helpers outside #[test] functions; a bad fixture should fail the test"
)]

use ed25519_dalek::SigningKey;
use proptest::prelude::*;
use vigil_core::signed_response::{
    Binding, PinnedKey, ResponseHeader, TrustAnchor, VerifyError, sign_response, verify,
};

fn signing_key() -> SigningKey {
    SigningKey::from_bytes(&[42u8; 32])
}

fn anchor() -> TrustAnchor {
    TrustAnchor::from_keys(vec![PinnedKey {
        public_key: signing_key().verifying_key(),
        not_after: u64::MAX,
    }])
}

fn valid_case() -> impl Strategy<Value = ([u8; 32], ResponseHeader, Vec<u8>, u64, u64)> {
    (
        any::<[u8; 32]>(),
        1u64..=u64::MAX,
        any::<u64>(),
        0u64..=u64::MAX - 400,
        1u64..=300,
        proptest::collection::vec(any::<u8>(), 0..512),
    )
        .prop_flat_map(
            |(request_hash, chain_id, block_number, issued_at, lifetime, body)| {
                let expires_at = issued_at + lifetime;
                let header = ResponseHeader {
                    chain_id,
                    block_number,
                    issued_at,
                    expires_at,
                };
                (
                    Just(request_hash),
                    Just(header),
                    Just(body),
                    issued_at.saturating_sub(60)..expires_at,
                    0..=block_number,
                )
            },
        )
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 512, ..ProptestConfig::default() })]

    #[test]
    fn arbitrary_bytes_never_verify(input in proptest::collection::vec(any::<u8>(), 0..2048)) {
        prop_assert!(
            verify(&input, &[0u8; 32], &Binding::ChainIndependent, &anchor(), 0).is_err()
        );
    }

    #[test]
    fn arbitrary_json_objects_never_verify(
        fields in proptest::collection::btree_map("[a-z_]{1,12}", "[ -~]{0,40}", 0..10)
    ) {
        let input = serde_json::to_vec(&fields).unwrap();
        prop_assert!(
            verify(&input, &[0u8; 32], &Binding::ChainIndependent, &anchor(), 0).is_err()
        );
    }

    #[test]
    fn every_signed_response_inside_its_window_verifies(
        (request_hash, header, body, now, min_block) in valid_case()
    ) {
        let envelope = sign_response(&signing_key(), &request_hash, &header, &body);
        let binding = Binding::Chain { chain_id: header.chain_id, min_block };
        let verified = verify(&envelope, &request_hash, &binding, &anchor(), now).unwrap();
        prop_assert_eq!(verified.body, body);
        prop_assert_eq!(verified.header, header);
    }

    #[test]
    fn any_single_byte_change_is_rejected(
        (request_hash, header, body, now, min_block) in valid_case(),
        position in any::<proptest::sample::Index>(),
        replacement in any::<u8>(),
    ) {
        let mut envelope = sign_response(&signing_key(), &request_hash, &header, &body);
        let index = position.index(envelope.len());
        prop_assume!(envelope[index] != replacement);
        envelope[index] = replacement;
        let binding = Binding::Chain { chain_id: header.chain_id, min_block };
        prop_assert!(verify(&envelope, &request_hash, &binding, &anchor(), now).is_err());
    }

    #[test]
    fn any_other_request_hash_is_rejected(
        (request_hash, header, body, now, min_block) in valid_case(),
        other in any::<[u8; 32]>(),
    ) {
        prop_assume!(other != request_hash);
        let envelope = sign_response(&signing_key(), &request_hash, &header, &body);
        let binding = Binding::Chain { chain_id: header.chain_id, min_block };
        prop_assert_eq!(
            verify(&envelope, &other, &binding, &anchor(), now),
            Err(VerifyError::BadSignature)
        );
    }

    #[test]
    fn decimal_fields_accept_exactly_the_canonical_form(value in any::<u64>(), prefix in "[0+ -]") {
        let header = ResponseHeader {
            chain_id: 0,
            block_number: 0,
            issued_at: 1000,
            expires_at: 1060,
        };
        let envelope = sign_response(&signing_key(), &[0u8; 32], &header, b"{}");
        let mut map: serde_json::Map<String, serde_json::Value> =
            serde_json::from_slice(&envelope).unwrap();
        map.insert("block_number".into(), format!("{prefix}{value}").into());
        let tampered = serde_json::to_vec(&map).unwrap();
        prop_assert_eq!(
            verify(&tampered, &[0u8; 32], &Binding::ChainIndependent, &anchor(), 1000),
            Err(VerifyError::Malformed)
        );
        map.insert("block_number".into(), value.to_string().into());
        let canonical = serde_json::to_vec(&map).unwrap();
        prop_assert_ne!(
            verify(&canonical, &[0u8; 32], &Binding::ChainIndependent, &anchor(), 1000),
            Err(VerifyError::Malformed)
        );
    }
}

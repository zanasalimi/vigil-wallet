#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "fixture helpers outside #[test] functions; a bad fixture should fail the test"
)]

use ed25519_dalek::{Signature, SigningKey, VerifyingKey};
use vigil_core::signed_response::{
    Binding, PinnedKey, ResponseHeader, TrustAnchor, VerifyError, effective_now, key_id,
    sign_response, signed_payload, verify,
};

// RFC 8032 section 7.1, TEST 1 and TEST 2 key pairs.
const KEY_1_SECRET: &str = "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60";
const KEY_1_PUBLIC: &str = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";
const KEY_2_SECRET: &str = "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb";

// Golden vector computed with an independent Ed25519 implementation from the byte layout in
// the API contract. Request hash is SHA-256 of "VIGIL-REQUEST-V1 test vector".
const GOLDEN_REQUEST_HASH: &str =
    "c00bcfb06423b037ed91ece31985fb6b6ff6b6b3384a1e31bdef1a9ea14ce40b";
const GOLDEN_BODY: &[u8] = br#"{"flags":[],"next":"1042","has_more":false,"watcher_head":[]}"#;
const GOLDEN_PAYLOAD: &str = concat!(
    "564947494c2d5349474e45442d524553504f4e534500", // "VIGIL-SIGNED-RESPONSE" 0x00
    "01",                                           // version
    "c00bcfb06423b037ed91ece31985fb6b6ff6b6b3384a1e31bdef1a9ea14ce40b", // request hash
    "0000000000aa36a7",                             // chain id 11155111
    "00000000006f9235",                             // block 7311925
    "000000006936a1a0",                             // issued_at 1765188000
    "000000006936a1dc",                             // expires_at 1765188060
    "4b6a1c0fe85c238b45971b8f8a63e00025611a6994393832b8c4a9ecf473a50b", // body hash
);
const GOLDEN_ENVELOPE: &str = r#"{"v":1,"kid":"21fe31dfa154a261","chain_id":"11155111","block_number":"7311925","issued_at":"1765188000","expires_at":"1765188060","body":"eyJmbGFncyI6W10sIm5leHQiOiIxMDQyIiwiaGFzX21vcmUiOmZhbHNlLCJ3YXRjaGVyX2hlYWQiOltdfQ","sig":"aUfEWUeRaYaQWyjSiDZqRHiDmQ8_fGbdFAFMdBwgH8qinK2dUCcBUpT2ZJcXu1080ZvIcK39hLqV60NBxDsCBQ"}"#;
const GOLDEN_NOW: u64 = 1_765_188_030;
const GOLDEN_HEADER: ResponseHeader = ResponseHeader {
    chain_id: 11_155_111,
    block_number: 7_311_925,
    issued_at: 1_765_188_000,
    expires_at: 1_765_188_060,
};
const GOLDEN_BINDING: Binding = Binding::Chain {
    chain_id: 11_155_111,
    min_block: 7_311_900,
};

fn bytes<const N: usize>(hex: &str) -> [u8; N] {
    let decoded: Vec<u8> = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect();
    decoded.try_into().unwrap()
}

fn key_1() -> SigningKey {
    SigningKey::from_bytes(&bytes(KEY_1_SECRET))
}

fn key_2() -> SigningKey {
    SigningKey::from_bytes(&bytes(KEY_2_SECRET))
}

fn anchor_for(key: &SigningKey, not_after: u64) -> TrustAnchor {
    TrustAnchor::from_keys(vec![PinnedKey {
        public_key: key.verifying_key(),
        not_after,
    }])
}

fn anchor() -> TrustAnchor {
    anchor_for(&key_1(), u64::MAX)
}

fn request_hash() -> [u8; 32] {
    bytes(GOLDEN_REQUEST_HASH)
}

fn chain_independent(issued_at: u64) -> ResponseHeader {
    ResponseHeader {
        chain_id: 0,
        block_number: 0,
        issued_at,
        expires_at: issued_at + 60,
    }
}

fn envelope_json(envelope: &[u8]) -> serde_json::Map<String, serde_json::Value> {
    serde_json::from_slice(envelope).unwrap()
}

fn with_field(envelope: &[u8], field: &str, value: serde_json::Value) -> Vec<u8> {
    let mut map = envelope_json(envelope);
    map.insert(field.to_owned(), value);
    serde_json::to_vec(&map).unwrap()
}

mod rfc8032 {
    use super::*;
    use ed25519_dalek::Signer;

    #[test]
    fn test_1_public_key_and_signature_match_the_rfc() {
        let key = key_1();
        assert_eq!(key.verifying_key().to_bytes(), bytes::<32>(KEY_1_PUBLIC));
        let expected: [u8; 64] = bytes(concat!(
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155",
            "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
        ));
        assert_eq!(key.sign(b"").to_bytes(), expected);
    }

    #[test]
    fn test_2_signature_verifies_strictly() {
        let public = VerifyingKey::from_bytes(&bytes(
            "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c",
        ))
        .unwrap();
        let signature = Signature::from_bytes(&bytes(concat!(
            "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da",
            "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00"
        )));
        assert!(public.verify_strict(&[0x72], &signature).is_ok());
        assert!(public.verify_strict(&[0x73], &signature).is_err());
    }
}

mod payload {
    use super::*;

    #[test]
    fn matches_the_contract_layout_byte_for_byte() {
        let payload = signed_payload(&request_hash(), &GOLDEN_HEADER, GOLDEN_BODY);
        assert_eq!(payload, bytes::<119>(GOLDEN_PAYLOAD));
    }

    #[test]
    fn key_id_is_the_first_eight_fingerprint_bytes_in_lowercase_hex() {
        assert_eq!(key_id(&key_1().verifying_key()), "21fe31dfa154a261");
    }

    #[test]
    fn signer_reproduces_the_independent_envelope() {
        let envelope = sign_response(&key_1(), &request_hash(), &GOLDEN_HEADER, GOLDEN_BODY);
        assert_eq!(String::from_utf8(envelope).unwrap(), GOLDEN_ENVELOPE);
    }
}

mod accepts {
    use super::*;

    #[test]
    fn the_golden_envelope() {
        let verified = verify(
            GOLDEN_ENVELOPE.as_bytes(),
            &request_hash(),
            &GOLDEN_BINDING,
            &anchor(),
            GOLDEN_NOW,
        )
        .unwrap();
        assert_eq!(verified.body, GOLDEN_BODY);
        assert_eq!(verified.kid, "21fe31dfa154a261");
        assert_eq!(verified.header, GOLDEN_HEADER);
    }

    #[test]
    fn a_chain_independent_response() {
        let envelope = sign_response(&key_1(), &request_hash(), &chain_independent(1000), b"{}");
        let verified = verify(
            &envelope,
            &request_hash(),
            &Binding::ChainIndependent,
            &anchor(),
            1000,
        )
        .unwrap();
        assert_eq!(verified.body, b"{}");
    }

    #[test]
    fn an_empty_body() {
        let envelope = sign_response(&key_1(), &request_hash(), &chain_independent(1000), b"");
        let verified = verify(
            &envelope,
            &request_hash(),
            &Binding::ChainIndependent,
            &anchor(),
            1000,
        )
        .unwrap();
        assert!(verified.body.is_empty());
    }

    #[test]
    fn a_response_issued_up_to_sixty_seconds_ahead_of_the_clock() {
        let envelope = sign_response(&key_1(), &request_hash(), &chain_independent(1060), b"{}");
        assert!(
            verify(
                &envelope,
                &request_hash(),
                &Binding::ChainIndependent,
                &anchor(),
                1000
            )
            .is_ok()
        );
    }

    #[test]
    fn a_lifetime_of_exactly_three_hundred_seconds() {
        let header = ResponseHeader {
            chain_id: 0,
            block_number: 0,
            issued_at: 1000,
            expires_at: 1300,
        };
        let envelope = sign_response(&key_1(), &request_hash(), &header, b"{}");
        assert!(
            verify(
                &envelope,
                &request_hash(),
                &Binding::ChainIndependent,
                &anchor(),
                1299
            )
            .is_ok()
        );
    }

    #[test]
    fn a_block_equal_to_the_minimum() {
        let binding = Binding::Chain {
            chain_id: 11_155_111,
            min_block: 7_311_925,
        };
        assert!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &binding,
                &anchor(),
                GOLDEN_NOW
            )
            .is_ok()
        );
    }

    #[test]
    fn surrounding_whitespace() {
        let envelope = format!("\n {GOLDEN_ENVELOPE}\t\n");
        assert!(
            verify(
                envelope.as_bytes(),
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor(),
                GOLDEN_NOW
            )
            .is_ok()
        );
    }

    #[test]
    fn with_any_of_several_pinned_keys() {
        let anchor = TrustAnchor::from_keys(vec![
            PinnedKey {
                public_key: key_2().verifying_key(),
                not_after: u64::MAX,
            },
            PinnedKey {
                public_key: key_1().verifying_key(),
                not_after: u64::MAX,
            },
        ]);
        assert!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor,
                GOLDEN_NOW
            )
            .is_ok()
        );
    }
}

mod rejects {
    use super::*;

    fn check(envelope: &[u8], expected: VerifyError) {
        assert_eq!(
            verify(
                envelope,
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor(),
                GOLDEN_NOW
            ),
            Err(expected)
        );
    }

    #[test]
    fn a_tampered_body() {
        let envelope = with_field(
            GOLDEN_ENVELOPE.as_bytes(),
            "body",
            "eyJmbGFncyI6W10sIm5leHQiOiIxMDQzIiwiaGFzX21vcmUiOmZhbHNlLCJ3YXRjaGVyX2hlYWQiOltdfQ"
                .into(),
        );
        check(&envelope, VerifyError::BadSignature);
    }

    #[test]
    fn a_tampered_header_field() {
        let envelope = with_field(GOLDEN_ENVELOPE.as_bytes(), "block_number", "7311926".into());
        check(&envelope, VerifyError::BadSignature);
    }

    #[test]
    fn a_tampered_signature() {
        let mut map = envelope_json(GOLDEN_ENVELOPE.as_bytes());
        let sig = map["sig"].as_str().unwrap().replacen('a', "b", 1);
        map.insert("sig".into(), sig.into());
        check(
            &serde_json::to_vec(&map).unwrap(),
            VerifyError::BadSignature,
        );
    }

    #[test]
    fn a_response_to_another_request() {
        let other = [7u8; 32];
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &other,
                &GOLDEN_BINDING,
                &anchor(),
                GOLDEN_NOW
            ),
            Err(VerifyError::BadSignature)
        );
    }

    #[test]
    fn a_key_outside_the_trust_anchor() {
        let envelope = sign_response(&key_2(), &request_hash(), &GOLDEN_HEADER, GOLDEN_BODY);
        check(&envelope, VerifyError::UnknownKey);
    }

    #[test]
    fn a_wrong_key_claiming_a_pinned_kid() {
        let forged = sign_response(&key_2(), &request_hash(), &GOLDEN_HEADER, GOLDEN_BODY);
        let envelope = with_field(&forged, "kid", "21fe31dfa154a261".into());
        check(&envelope, VerifyError::BadSignature);
    }

    #[test]
    fn a_key_past_its_not_after() {
        let anchor = anchor_for(&key_1(), GOLDEN_NOW - 1);
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor,
                GOLDEN_NOW
            ),
            Err(VerifyError::KeyExpired)
        );
    }

    #[test]
    fn nothing_when_the_anchor_is_empty() {
        let anchor = TrustAnchor::from_keys(Vec::new());
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor,
                GOLDEN_NOW
            ),
            Err(VerifyError::UnknownKey)
        );
    }

    #[test]
    fn an_unsupported_version() {
        let envelope = with_field(GOLDEN_ENVELOPE.as_bytes(), "v", 2.into());
        check(&envelope, VerifyError::UnsupportedVersion);
    }

    #[test]
    fn a_response_for_another_chain() {
        let binding = Binding::Chain {
            chain_id: 1,
            min_block: 0,
        };
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &binding,
                &anchor(),
                GOLDEN_NOW
            ),
            Err(VerifyError::BindingMismatch)
        );
    }

    #[test]
    fn a_chain_response_where_none_is_expected() {
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &Binding::ChainIndependent,
                &anchor(),
                GOLDEN_NOW
            ),
            Err(VerifyError::BindingMismatch)
        );
    }

    #[test]
    fn a_chain_independent_response_where_a_chain_is_expected() {
        let envelope = sign_response(&key_1(), &request_hash(), &chain_independent(1000), b"{}");
        let binding = Binding::Chain {
            chain_id: 11_155_111,
            min_block: 0,
        };
        assert_eq!(
            verify(&envelope, &request_hash(), &binding, &anchor(), 1000),
            Err(VerifyError::BindingMismatch)
        );
    }

    #[test]
    fn a_half_zero_chain_independent_header() {
        let header = ResponseHeader {
            chain_id: 0,
            block_number: 5,
            issued_at: 1000,
            expires_at: 1060,
        };
        let envelope = sign_response(&key_1(), &request_hash(), &header, b"{}");
        assert_eq!(
            verify(
                &envelope,
                &request_hash(),
                &Binding::ChainIndependent,
                &anchor(),
                1000
            ),
            Err(VerifyError::BindingMismatch)
        );
    }

    #[test]
    fn a_chain_binding_to_chain_zero() {
        let envelope = sign_response(&key_1(), &request_hash(), &chain_independent(1000), b"{}");
        let binding = Binding::Chain {
            chain_id: 0,
            min_block: 0,
        };
        assert_eq!(
            verify(&envelope, &request_hash(), &binding, &anchor(), 1000),
            Err(VerifyError::BindingMismatch)
        );
    }

    #[test]
    fn a_block_older_than_the_minimum() {
        let binding = Binding::Chain {
            chain_id: 11_155_111,
            min_block: 7_311_926,
        };
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &binding,
                &anchor(),
                GOLDEN_NOW
            ),
            Err(VerifyError::StaleBlock)
        );
    }

    fn check_time(header: &ResponseHeader, now: u64, expected: VerifyError) {
        let envelope = sign_response(&key_1(), &request_hash(), header, b"{}");
        assert_eq!(
            verify(
                &envelope,
                &request_hash(),
                &Binding::ChainIndependent,
                &anchor(),
                now
            ),
            Err(expected)
        );
    }

    #[test]
    fn expiry_before_issue() {
        let header = ResponseHeader {
            chain_id: 0,
            block_number: 0,
            issued_at: 1000,
            expires_at: 999,
        };
        check_time(&header, 1000, VerifyError::ValidityTooLong);
    }

    #[test]
    fn expiry_equal_to_issue() {
        let header = ResponseHeader {
            chain_id: 0,
            block_number: 0,
            issued_at: 1000,
            expires_at: 1000,
        };
        check_time(&header, 1000, VerifyError::ValidityTooLong);
    }

    #[test]
    fn a_lifetime_over_three_hundred_seconds() {
        let header = ResponseHeader {
            chain_id: 0,
            block_number: 0,
            issued_at: 1000,
            expires_at: 1301,
        };
        check_time(&header, 1000, VerifyError::ValidityTooLong);
    }

    #[test]
    fn a_response_issued_more_than_sixty_seconds_ahead() {
        check_time(&chain_independent(1061), 1000, VerifyError::NotYetValid);
    }

    #[test]
    fn a_response_at_its_expiry() {
        check_time(&chain_independent(1000), 1060, VerifyError::Expired);
    }

    #[test]
    fn a_replayed_response_after_expiry() {
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor(),
                GOLDEN_HEADER.expires_at + 3600
            ),
            Err(VerifyError::Expired)
        );
    }

    #[test]
    fn timestamps_near_the_integer_limit() {
        let header = ResponseHeader {
            chain_id: 0,
            block_number: 0,
            issued_at: u64::MAX - 10,
            expires_at: u64::MAX,
        };
        check_time(&header, u64::MAX, VerifyError::Expired);
        check_time(&header, 0, VerifyError::NotYetValid);
    }
}

mod rejects_malformed {
    use super::*;

    fn check(envelope: &[u8]) {
        assert_eq!(
            verify(
                envelope,
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor(),
                GOLDEN_NOW
            ),
            Err(VerifyError::Malformed)
        );
    }

    fn check_field(field: &str, value: serde_json::Value) {
        check(&with_field(GOLDEN_ENVELOPE.as_bytes(), field, value));
    }

    #[test]
    fn empty_input() {
        check(b"");
    }

    #[test]
    fn non_json() {
        check(b"not json");
    }

    #[test]
    fn a_byte_order_mark() {
        check(&[b"\xef\xbb\xbf".as_slice(), GOLDEN_ENVELOPE.as_bytes()].concat());
    }

    #[test]
    fn trailing_data() {
        check(format!("{GOLDEN_ENVELOPE}{{}}").as_bytes());
    }

    #[test]
    fn an_unknown_field() {
        check_field("extra", "x".into());
    }

    #[test]
    fn a_missing_field() {
        let mut map = envelope_json(GOLDEN_ENVELOPE.as_bytes());
        map.remove("expires_at");
        check(&serde_json::to_vec(&map).unwrap());
    }

    #[test]
    fn a_duplicate_field() {
        let envelope = GOLDEN_ENVELOPE.replacen(r#""v":1,"#, r#""v":1,"v":1,"#, 1);
        check(envelope.as_bytes());
    }

    #[test]
    fn an_envelope_over_one_mebibyte() {
        let padded = format!("{GOLDEN_ENVELOPE}{}", " ".repeat(1024 * 1024));
        check(padded.as_bytes());
    }

    #[test]
    fn a_version_that_is_not_an_integer() {
        check_field("v", "1".into());
        check_field("v", serde_json::json!(1.0));
        check_field("v", serde_json::json!(-1));
    }

    #[test]
    fn integers_that_are_not_canonical_decimal_strings() {
        for value in [
            "",
            "0011155111",
            "+11155111",
            "-1",
            " 11155111",
            "11155111 ",
            "1e3",
            "0x10",
        ] {
            check_field("chain_id", value.into());
        }
        check_field("chain_id", serde_json::json!(11_155_111));
        check_field("issued_at", "18446744073709551616".into());
    }

    #[test]
    fn a_kid_that_is_not_sixteen_lowercase_hex_characters() {
        for value in [
            "21FE31DFA154A261",
            "21fe31dfa154a26",
            "21fe31dfa154a2611",
            "21fe31dfa154a26g",
        ] {
            check_field("kid", value.into());
        }
    }

    #[test]
    fn padded_base64() {
        check_field(
            "sig",
            format!(
                "{}==",
                envelope_json(GOLDEN_ENVELOPE.as_bytes())["sig"]
                    .as_str()
                    .unwrap()
            )
            .into(),
        );
        check_field("body", "e30=".into());
    }

    #[test]
    fn standard_alphabet_base64() {
        check_field("body", "+/8".into());
    }

    #[test]
    fn non_canonical_base64_trailing_bits() {
        // "e30" decodes to "{}"; "e31" carries the same bytes with non-zero trailing bits.
        check_field("body", "e31".into());
    }

    #[test]
    fn a_signature_of_the_wrong_length() {
        check_field("sig", "AAAA".into());
    }
}

mod clock {
    use super::*;

    #[test]
    fn uses_the_later_of_system_and_chain_time() {
        assert_eq!(effective_now(1000, None), 1000);
        assert_eq!(effective_now(1000, Some(900)), 1000);
        assert_eq!(effective_now(1000, Some(1100)), 1100);
    }

    #[test]
    fn chain_time_can_only_expire_a_response() {
        let envelope = sign_response(&key_1(), &request_hash(), &chain_independent(1000), b"{}");
        let now = effective_now(1000, Some(5000));
        assert_eq!(
            verify(
                &envelope,
                &request_hash(),
                &Binding::ChainIndependent,
                &anchor(),
                now
            ),
            Err(VerifyError::Expired)
        );
        let now = effective_now(1000, Some(0));
        assert!(
            verify(
                &envelope,
                &request_hash(),
                &Binding::ChainIndependent,
                &anchor(),
                now
            )
            .is_ok()
        );
    }
}

mod order {
    use super::*;

    // Verification stops at the first failure, so an envelope wrong in several ways reports
    // the earliest check.
    #[test]
    fn version_is_checked_before_the_key() {
        let forged = sign_response(&key_2(), &request_hash(), &GOLDEN_HEADER, GOLDEN_BODY);
        let envelope = with_field(&forged, "v", 9.into());
        assert_eq!(
            verify(
                &envelope,
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor(),
                GOLDEN_NOW
            ),
            Err(VerifyError::UnsupportedVersion)
        );
    }

    #[test]
    fn the_signature_is_checked_before_binding_and_time() {
        let envelope = with_field(GOLDEN_ENVELOPE.as_bytes(), "chain_id", "1".into());
        let binding = Binding::Chain {
            chain_id: 5,
            min_block: u64::MAX,
        };
        assert_eq!(
            verify(&envelope, &request_hash(), &binding, &anchor(), u64::MAX),
            Err(VerifyError::BadSignature)
        );
    }

    #[test]
    fn binding_is_checked_before_time() {
        let binding = Binding::Chain {
            chain_id: 11_155_111,
            min_block: u64::MAX,
        };
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &binding,
                &anchor(),
                u64::MAX
            ),
            Err(VerifyError::StaleBlock)
        );
    }

    #[test]
    fn a_wrong_length_request_hash_is_malformed() {
        assert_eq!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &[0u8; 31],
                &GOLDEN_BINDING,
                &anchor(),
                GOLDEN_NOW
            ),
            Err(VerifyError::Malformed)
        );
    }
}

mod custom_anchor {
    use super::*;

    #[test]
    fn accepts_a_valid_public_key() {
        let anchor = TrustAnchor::custom(&key_1().verifying_key().to_bytes()).unwrap();
        assert!(
            verify(
                GOLDEN_ENVELOPE.as_bytes(),
                &request_hash(),
                &GOLDEN_BINDING,
                &anchor,
                GOLDEN_NOW
            )
            .is_ok()
        );
    }

    #[test]
    fn rejects_a_key_of_the_wrong_length() {
        assert_eq!(
            TrustAnchor::custom(&[1u8; 31]).err(),
            Some(VerifyError::Malformed)
        );
    }

    #[test]
    fn rejects_a_small_order_key() {
        // The identity point: every signature check against it is meaningless.
        let mut identity = [0u8; 32];
        identity[0] = 1;
        assert_eq!(
            TrustAnchor::custom(&identity).err(),
            Some(VerifyError::Malformed)
        );
    }

    #[test]
    fn treats_the_development_key_by_build() {
        let result = TrustAnchor::custom(&DEV_PUBLIC_KEY);
        if cfg!(feature = "dev-key") {
            assert!(result.is_ok());
        } else {
            assert_eq!(result.err(), Some(VerifyError::UnknownKey));
        }
    }
}

/// The committed development public key, copied so these tests also run without the feature
/// that compiles it into the library.
const DEV_PUBLIC_KEY: [u8; 32] = [
    0x60, 0xdc, 0xb2, 0xcd, 0x51, 0x14, 0xc2, 0xbb, 0x6c, 0x5e, 0xf1, 0xee, 0xc7, 0x0a, 0xbb, 0xa0,
    0xb8, 0xd7, 0x47, 0x40, 0x9b, 0x27, 0x72, 0x6b, 0xc7, 0x29, 0x42, 0xe6, 0x79, 0x4e, 0x22, 0x81,
];

mod bundled_anchor {
    use super::*;

    #[test]
    fn pins_the_development_key_only_with_the_dev_key_feature() {
        let dev = VerifyingKey::from_bytes(&DEV_PUBLIC_KEY).unwrap();
        assert_eq!(
            TrustAnchor::bundled().contains(&dev),
            cfg!(feature = "dev-key")
        );
    }

    #[test]
    fn recognises_the_development_key_in_every_build() {
        assert!(vigil_core::signed_response::is_dev_public_key(
            &DEV_PUBLIC_KEY
        ));
        assert!(!vigil_core::signed_response::is_dev_public_key(&[7; 32]));
    }

    #[test]
    fn development_key_id_is_stable() {
        let dev = VerifyingKey::from_bytes(&DEV_PUBLIC_KEY).unwrap();
        assert_eq!(key_id(&dev), "428e02c6bfc0ce1c");
    }
}

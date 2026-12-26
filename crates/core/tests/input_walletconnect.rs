use alloy_primitives::hex;
use proptest::prelude::*;
use vigil_core::input::walletconnect::{MAX_PAIRING_URI_LEN, PairingError, parse};

const TOPIC: &str = "7f6e504bfad60b485450578e05678ed3e8e8c4751d3c6160be17160d63ec90f9";
const SYM_KEY: &str = "587d5484ce2a2a6ee3ba1962fdd7e8588e06200c46823bd18fbd67def96ad303";
const TOPIC_BYTES: [u8; 32] =
    hex!("7f6e504bfad60b485450578e05678ed3e8e8c4751d3c6160be17160d63ec90f9");
const SYM_KEY_BYTES: [u8; 32] =
    hex!("587d5484ce2a2a6ee3ba1962fdd7e8588e06200c46823bd18fbd67def96ad303");

fn parse_err(input: &str) -> Option<PairingError> {
    parse(input).err()
}

fn uri(query: &str) -> String {
    format!("wc:{TOPIC}@2?{query}")
}

#[test]
fn full_pairing_uri() {
    let pairing = parse(&uri(&format!(
        "relay-protocol=irn&symKey={SYM_KEY}&expiryTimestamp=1705669012&methods=[wc_sessionPropose],[wc_authRequest,wc_authBatchRequest]"
    )))
    .unwrap();
    assert_eq!(pairing.topic, TOPIC_BYTES);
    assert_eq!(pairing.sym_key.expose_bytes(), &SYM_KEY_BYTES);
    assert_eq!(pairing.relay_protocol, "irn");
    assert_eq!(pairing.relay_data, None);
    assert_eq!(pairing.expiry_timestamp, Some(1_705_669_012));
    assert_eq!(
        pairing.methods,
        vec![
            vec!["wc_sessionPropose".to_owned()],
            vec![
                "wc_authRequest".to_owned(),
                "wc_authBatchRequest".to_owned()
            ],
        ]
    );
}

#[test]
fn minimal_pairing_uri() {
    let pairing = parse(&uri(&format!("symKey={SYM_KEY}&relay-protocol=irn"))).unwrap();
    assert_eq!(pairing.expiry_timestamp, None);
    assert!(pairing.methods.is_empty());
}

#[test]
fn percent_encoded_values_are_decoded() {
    let pairing = parse(&uri(&format!(
        "symKey={SYM_KEY}&relay-protocol=irn&methods=%5Bwc_sessionPropose%5D&relay-data=abc"
    )))
    .unwrap();
    assert_eq!(pairing.methods, vec![vec!["wc_sessionPropose".to_owned()]]);
    assert_eq!(pairing.relay_data.as_deref(), Some("abc"));
}

#[test]
fn version_one_is_refused() {
    assert_eq!(
        parse_err(
            "wc:8a5e5bdc-a0e4-4702-ba63-8f1a5655744f@1?bridge=https%3A%2F%2Fbridge.walletconnect.org&key=41791102999c339c844880b23950704cc43aa840f3739e365323cda4dfa89e7a"
        ),
        Some(PairingError::UnsupportedVersion)
    );
}

#[test]
fn other_or_missing_versions_are_refused() {
    for version in ["@3", "@", "@02", "@2.0", ""] {
        let input = format!("wc:{TOPIC}{version}?symKey={SYM_KEY}&relay-protocol=irn");
        assert_eq!(
            parse_err(&input),
            Some(PairingError::UnsupportedVersion),
            "{version}"
        );
    }
}

#[test]
fn scheme_must_be_wc() {
    for input in [
        format!("wc://{TOPIC}@2?symKey={SYM_KEY}&relay-protocol=irn"),
        format!("wx:{TOPIC}@2?symKey={SYM_KEY}&relay-protocol=irn"),
        String::new(),
    ] {
        assert_eq!(
            parse_err(&input),
            Some(PairingError::NotPairingUri),
            "{input}"
        );
    }
    assert!(parse(&format!("WC:{TOPIC}@2?symKey={SYM_KEY}&relay-protocol=irn")).is_ok());
}

#[test]
fn topic_must_be_32_bytes_of_hex() {
    let short = &TOPIC[..63];
    let long = format!("{TOPIC}0");
    let not_hex = format!("{}g", &TOPIC[..63]);
    for topic in [short, long.as_str(), not_hex.as_str(), ""] {
        let input = format!("wc:{topic}@2?symKey={SYM_KEY}&relay-protocol=irn");
        assert_eq!(
            parse_err(&input),
            Some(PairingError::InvalidTopic),
            "{topic}"
        );
    }
}

#[test]
fn sym_key_must_be_32_bytes_of_hex() {
    let short = &SYM_KEY[..62];
    let long = format!("{SYM_KEY}00");
    let not_hex = format!("{}zz", &SYM_KEY[..62]);
    for key in [short, long.as_str(), not_hex.as_str(), ""] {
        let input = uri(&format!("symKey={key}&relay-protocol=irn"));
        assert_eq!(
            parse_err(&input),
            Some(PairingError::InvalidSymKey),
            "{key}"
        );
    }
}

#[test]
fn required_parameters() {
    assert_eq!(
        parse_err(&uri("relay-protocol=irn")),
        Some(PairingError::MissingParameter("symKey"))
    );
    assert_eq!(
        parse_err(&uri(&format!("symKey={SYM_KEY}"))),
        Some(PairingError::MissingParameter("relay-protocol"))
    );
    assert_eq!(
        parse_err(&format!("wc:{TOPIC}@2")),
        Some(PairingError::MissingParameter("symKey"))
    );
}

#[test]
fn duplicate_known_parameters_are_rejected() {
    assert_eq!(
        parse_err(&uri(&format!(
            "symKey={SYM_KEY}&symKey={SYM_KEY}&relay-protocol=irn"
        ))),
        Some(PairingError::DuplicateParameter("symKey"))
    );
    assert_eq!(
        parse_err(&uri(&format!(
            "symKey={SYM_KEY}&relay-protocol=irn&relay-protocol=evil"
        ))),
        Some(PairingError::DuplicateParameter("relay-protocol"))
    );
}

#[test]
fn unknown_parameters_are_ignored() {
    let pairing = parse(&uri(&format!(
        "symKey={SYM_KEY}&relay-protocol=irn&futureFlag=1&futureFlag=2"
    )));
    assert!(pairing.is_ok());
}

#[test]
fn invalid_parameter_values() {
    let cases = [
        ("relay-protocol=IRN!", "relay-protocol"),
        ("relay-protocol=irn&expiryTimestamp=soon", "expiryTimestamp"),
        (
            "relay-protocol=irn&expiryTimestamp=18446744073709551616",
            "expiryTimestamp",
        ),
        ("relay-protocol=irn&methods=wc_sessionPropose", "methods"),
        ("relay-protocol=irn&methods=[]", "methods"),
        ("relay-protocol=irn&methods=[a],", "methods"),
        ("relay-protocol=irn&methods=[a%20b]", "methods"),
        ("relay-protocol=irn&methods=[a][b]", "methods"),
        ("relay-protocol=irn&relay-data=%0A", "relay-data"),
    ];
    for (query, param) in cases {
        let input = uri(&format!("symKey={SYM_KEY}&{query}"));
        assert_eq!(
            parse_err(&input),
            Some(PairingError::InvalidParameter(param)),
            "{query}"
        );
    }
}

#[test]
fn malformed_queries_are_rejected() {
    for query in ["symKey", "&symKey=1", "symKey=1&", "=1"] {
        assert_eq!(
            parse_err(&uri(query)),
            Some(PairingError::MalformedQuery),
            "{query}"
        );
    }
    assert_eq!(
        parse_err(&uri(&format!("symKey={SYM_KEY}&relay-protocol=%ZZ"))),
        Some(PairingError::InvalidPercentEncoding)
    );
}

#[test]
fn whitespace_and_fragments_are_rejected() {
    for suffix in [" ", "\n", "#x"] {
        let input = format!(
            "{}{suffix}",
            uri(&format!("symKey={SYM_KEY}&relay-protocol=irn"))
        );
        assert_eq!(
            parse_err(&input),
            Some(PairingError::InvalidCharacter),
            "{suffix:?}"
        );
    }
}

#[test]
fn input_size_is_capped() {
    let padding = "a".repeat(MAX_PAIRING_URI_LEN);
    let input = uri(&format!("symKey={SYM_KEY}&relay-protocol=irn&x={padding}"));
    assert_eq!(parse_err(&input), Some(PairingError::TooLong));

    let many = vec!["x=1"; 17].join("&");
    let input = uri(&format!("symKey={SYM_KEY}&relay-protocol=irn&{many}"));
    assert_eq!(parse_err(&input), Some(PairingError::TooManyParameters));
}

#[test]
fn expiry_check() {
    let pairing = parse(&uri(&format!(
        "symKey={SYM_KEY}&relay-protocol=irn&expiryTimestamp=1000"
    )))
    .unwrap();
    assert!(!pairing.is_expired_at(999));
    assert!(pairing.is_expired_at(1000));
    assert!(pairing.is_expired_at(1001));
}

#[test]
fn debug_output_never_contains_the_sym_key() {
    let pairing = parse(&uri(&format!("symKey={SYM_KEY}&relay-protocol=irn"))).unwrap();
    let debug = format!("{pairing:?}");
    assert!(!debug.contains(SYM_KEY));
    assert!(!debug.contains("88, 125"));
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

proptest! {
    #[test]
    fn never_panics_on_arbitrary_text(input in "\\PC{0,300}") {
        let _ = parse(&input);
    }

    #[test]
    fn never_panics_on_near_valid_input(tail in "[0-9a-zA-Z@?&=%\\[\\],_\\-]{0,200}") {
        let _ = parse(&format!("wc:{TOPIC}@2?{tail}"));
        let _ = parse(&format!("wc:{tail}"));
    }

    #[test]
    fn round_trips(
        topic in any::<[u8; 32]>(),
        key in any::<[u8; 32]>(),
        expiry in any::<u64>(),
        upper in any::<bool>(),
    ) {
        let mut key_hex = to_hex(&key);
        if upper {
            key_hex = key_hex.to_uppercase();
        }
        let input = format!(
            "wc:{}@2?relay-protocol=irn&symKey={key_hex}&expiryTimestamp={expiry}",
            to_hex(&topic)
        );
        let pairing = parse(&input).unwrap();
        prop_assert_eq!(pairing.topic, topic);
        prop_assert_eq!(pairing.sym_key.expose_bytes(), &key);
        prop_assert_eq!(pairing.expiry_timestamp, Some(expiry));
    }
}

/// The app hands a link to this parser unread, so the deep-link fixtures are decided here.
#[test]
fn the_deep_link_fixtures_are_accepted_or_refused_as_they_say() {
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/attacks/cases");
    let (mut attacks, mut controls) = (0, 0);
    for entry in std::fs::read_dir(dir).unwrap() {
        let text = std::fs::read_to_string(entry.unwrap().path()).unwrap();
        let case: serde_json::Value = serde_json::from_str(&text).unwrap();
        if case["kind"] != "deep_link" {
            continue;
        }
        let id = case["id"].as_str().unwrap();
        let parsed = parse(case["input"]["url"].as_str().unwrap());
        if case["role"] == "attack" {
            attacks += 1;
            assert!(parsed.is_err(), "{id} was accepted");
        } else {
            controls += 1;
            assert_eq!(parsed.err(), None, "{id} was refused");
        }
    }
    assert_eq!((attacks, controls), (2, 3));
}

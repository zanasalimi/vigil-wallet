use alloy_primitives::{Address, U256, address};
use proptest::prelude::*;
use vigil_core::input::address::{AddressError, Target};
use vigil_core::input::deep_link::{
    DeepLink, DeepLinkError, MAX_LINK_LEN, SendPrefill, VerifiedHost, parse,
};
use vigil_core::input::walletconnect::PairingError;

const TOPIC: &str = "7f6e504bfad60b485450578e05678ed3e8e8c4751d3c6160be17160d63ec90f9";
const SYM_KEY: &str = "587d5484ce2a2a6ee3ba1962fdd7e8588e06200c46823bd18fbd67def96ad303";
const RECIPIENT: Address = address!("0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359");
const TOKEN: Address = address!("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");

#[expect(clippy::unwrap_used, reason = "a fixed host that is known to be valid")]
fn host() -> VerifiedHost {
    VerifiedHost::new("links.example.org").unwrap()
}

fn parse_err(input: &str, host: &VerifiedHost) -> Option<DeepLinkError> {
    parse(input, host).err()
}

fn prefill_of(input: &str) -> Option<SendPrefill> {
    match parse(input, &host()) {
        Ok(DeepLink::SendPrefill(prefill)) => Some(prefill),
        _ => None,
    }
}

fn encoded_pairing() -> String {
    format!("wc%3A{TOPIC}%402%3Frelay-protocol%3Dirn%26symKey%3D{SYM_KEY}")
}

#[test]
fn custom_scheme_pairing_handoff() {
    let link = parse(&format!("vigil://wc?uri={}", encoded_pairing()), &host()).unwrap();
    let DeepLink::WalletConnectPairing(pairing) = link else {
        panic!("expected a pairing");
    };
    assert_eq!(pairing.relay_protocol, "irn");
}

#[test]
fn verified_https_pairing_handoff() {
    let link = parse(
        &format!("https://links.example.org/wc?uri={}", encoded_pairing()),
        &host(),
    );
    assert!(matches!(link, Ok(DeepLink::WalletConnectPairing(_))));
    let link = parse(
        &format!("HTTPS://Links.Example.ORG/wc?uri={}", encoded_pairing()),
        &host(),
    );
    assert!(matches!(link, Ok(DeepLink::WalletConnectPairing(_))));
}

#[test]
fn invalid_pairing_is_reported() {
    assert_eq!(
        parse_err("vigil://wc?uri=wc%3Aabc%401", &host()),
        Some(DeepLinkError::InvalidPairing(
            PairingError::UnsupportedVersion
        ))
    );
}

#[test]
fn unencoded_pairing_uri_is_rejected() {
    let link = format!("vigil://wc?uri=wc:{TOPIC}@2?relay-protocol=irn&symKey={SYM_KEY}");
    assert!(parse(&link, &host()).is_err());
}

#[test]
fn send_prefill() {
    let prefill = prefill_of(
        "vigil://send?to=0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359&chainId=10&token=0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed&amount=1000000",
    );
    assert_eq!(
        prefill,
        Some(SendPrefill {
            to: Target::Address(RECIPIENT),
            chain_id: Some(10),
            token: Some(TOKEN),
            amount: Some(U256::from(1_000_000u32)),
        })
    );
}

#[test]
fn send_prefill_minimal_and_https() {
    let link = parse("https://links.example.org/send?to=alice.eth", &host()).unwrap();
    let DeepLink::SendPrefill(prefill) = link else {
        panic!("expected a send prefill");
    };
    let Target::Ens(name) = prefill.to else {
        panic!("expected an ENS name");
    };
    assert_eq!(name.as_str(), "alice.eth");
    assert_eq!(prefill.chain_id, None);
    assert_eq!(prefill.token, None);
    assert_eq!(prefill.amount, None);
}

#[test]
fn send_prefill_rules() {
    let to = "to=0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
    let cases = [
        (
            "chainId=1".to_owned(),
            DeepLinkError::MissingParameter("to"),
        ),
        (
            format!("{to}&to=alice.eth"),
            DeepLinkError::DuplicateParameter("to"),
        ),
        (
            format!("{to}&chainId=0"),
            DeepLinkError::InvalidParameter("chainId"),
        ),
        (
            format!("{to}&amount=1e18"),
            DeepLinkError::InvalidParameter("amount"),
        ),
        (
            format!("{to}&amount=1.5"),
            DeepLinkError::InvalidParameter("amount"),
        ),
        (
            format!("{to}&amount=-1"),
            DeepLinkError::InvalidParameter("amount"),
        ),
        (
            format!("{to}&token=usdc.eth"),
            DeepLinkError::InvalidParameter("token"),
        ),
        (
            "to=0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d35A".to_owned(),
            DeepLinkError::InvalidRecipient(AddressError::ChecksumMismatch),
        ),
    ];
    for (query, expected) in cases {
        assert_eq!(
            parse_err(&format!("vigil://send?{query}"), &host()),
            Some(expected),
            "{query}"
        );
    }
}

#[test]
fn only_the_two_routes_exist() {
    for link in [
        "vigil://settings?backend=https%3A%2F%2Fevil.example",
        "vigil://backend?url=https%3A%2F%2Fevil.example",
        "vigil://rpc?url=https%3A%2F%2Fevil.example",
        "vigil://trust?key=00",
        "vigil://config?rpcUrl=x",
        "vigil://sign?data=00",
        "vigil://Send?to=alice.eth",
        "vigil://?to=alice.eth",
        "https://links.example.org/settings?backend=x",
        "https://links.example.org/?to=alice.eth",
        "https://links.example.org?to=alice.eth",
    ] {
        assert_eq!(
            parse_err(link, &host()),
            Some(DeepLinkError::UnknownRoute),
            "{link}"
        );
    }
}

#[test]
fn no_route_accepts_settings_parameters() {
    let to = "to=0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
    for extra in [
        "backend=https%3A%2F%2Fevil.example",
        "backendUrl=https%3A%2F%2Fevil.example",
        "rpc=https%3A%2F%2Fevil.example",
        "rpcUrl=https%3A%2F%2Fevil.example",
        "trustAnchor=00",
        "serverKey=00",
        "setting=1",
    ] {
        assert_eq!(
            parse_err(&format!("vigil://send?{to}&{extra}"), &host()),
            Some(DeepLinkError::UnexpectedParameter),
            "{extra}"
        );
        assert_eq!(
            parse_err(
                &format!("vigil://wc?uri={}&{extra}", encoded_pairing()),
                &host()
            ),
            Some(DeepLinkError::UnexpectedParameter),
            "{extra}"
        );
    }
}

#[test]
fn send_route_does_not_accept_a_pairing_uri() {
    assert_eq!(
        parse_err(
            &format!("vigil://send?to=alice.eth&uri={}", encoded_pairing()),
            &host()
        ),
        Some(DeepLinkError::UnexpectedParameter)
    );
}

#[test]
fn pairing_route_needs_exactly_one_uri() {
    assert_eq!(
        parse_err("vigil://wc", &host()),
        Some(DeepLinkError::MissingParameter("uri"))
    );
    assert_eq!(
        parse_err(
            &format!("vigil://wc?uri={0}&uri={0}", encoded_pairing()),
            &host()
        ),
        Some(DeepLinkError::DuplicateParameter("uri"))
    );
}

#[test]
fn unverified_hosts_are_rejected() {
    for link in [
        "https://evil.example/send?to=alice.eth",
        "https://links.example.org.evil.example/send?to=alice.eth",
        "https://evil.example.links.example.org/send?to=alice.eth",
        "https://links.example.org@evil.example/send?to=alice.eth",
        "https://links.example.org:443/send?to=alice.eth",
        "https:///send?to=alice.eth",
    ] {
        assert_eq!(
            parse_err(link, &host()),
            Some(DeepLinkError::UnverifiedHost),
            "{link}"
        );
    }
}

#[test]
fn other_schemes_are_rejected() {
    for link in [
        "http://links.example.org/send?to=alice.eth",
        "vigil:send?to=alice.eth",
        "vigilant://send?to=alice.eth",
        "ethereum:alice.eth",
        "javascript:alert(1)",
        "",
    ] {
        assert_eq!(
            parse_err(link, &host()),
            Some(DeepLinkError::UnsupportedScheme),
            "{link}"
        );
    }
}

#[test]
fn malformed_links_are_rejected() {
    for link in [
        "vigil:///send?to=alice.eth",
        "vigil://send/?to=alice.eth",
        "vigil://send/x?to=alice.eth",
        "https://links.example.org/send/?to=alice.eth",
        "https://links.example.org//send?to=alice.eth",
    ] {
        assert_eq!(
            parse_err(link, &host()),
            Some(DeepLinkError::UnknownRoute),
            "{link}"
        );
    }
    for link in [
        "vigil://send?to=alice.eth#settings",
        "vigil://send?to=alice.eth ",
        "vigil://send?to=alice.eth\r\n",
    ] {
        assert_eq!(
            parse_err(link, &host()),
            Some(DeepLinkError::InvalidCharacter),
            "{link:?}"
        );
    }
    assert_eq!(
        parse_err("vigil://send?to", &host()),
        Some(DeepLinkError::MalformedQuery)
    );
    assert_eq!(
        parse_err("vigil://send?to=%E2%28", &host()),
        Some(DeepLinkError::InvalidPercentEncoding)
    );
}

#[test]
fn input_size_is_capped() {
    let link = format!("vigil://send?to=alice.eth&x={}", "a".repeat(MAX_LINK_LEN));
    assert_eq!(parse_err(&link, &host()), Some(DeepLinkError::TooLong));
}

#[test]
fn verified_host_must_be_a_plain_lowercase_hostname() {
    for candidate in [
        "",
        "Links.example.org",
        "links.example.org:443",
        "user@links.example.org",
        "links..example.org",
        ".links.example.org",
        "links.example.org.",
        "links example.org",
        "-links.example.org",
        "localhost",
    ] {
        assert_eq!(
            VerifiedHost::new(candidate).err(),
            Some(DeepLinkError::InvalidVerifiedHost),
            "{candidate}"
        );
    }
    assert!(VerifiedHost::new("a-b.example.org").is_ok());
}

proptest! {
    #[test]
    fn never_panics_on_arbitrary_text(input in "\\PC{0,300}") {
        let _ = parse(&input, &host());
    }

    #[test]
    fn never_panics_on_near_valid_input(tail in "[0-9a-zA-Z@/?&=%.:\\-]{0,200}") {
        let _ = parse(&format!("vigil://{tail}"), &host());
        let _ = parse(&format!("https://links.example.org/{tail}"), &host());
        let _ = parse(&format!("vigil://send?{tail}"), &host());
    }

    #[test]
    fn send_prefill_round_trips(
        to in any::<[u8; 20]>(),
        token in any::<[u8; 20]>(),
        chain_id in 1u64..,
        amount in any::<[u8; 32]>(),
    ) {
        let to = Address::from(to);
        let token = Address::from(token);
        let amount = U256::from_be_bytes(amount);
        let link = format!(
            "vigil://send?amount={amount}&token={}&chainId={chain_id}&to={}",
            token.to_checksum(None),
            to.to_checksum(None)
        );
        prop_assert_eq!(
            prefill_of(&link),
            Some(SendPrefill {
                to: Target::Address(to),
                chain_id: Some(chain_id),
                token: Some(token),
                amount: Some(amount),
            })
        );
    }
}

use alloy_primitives::{Address, U256, address};
use proptest::prelude::*;
use vigil_core::input::address::{AddressError, Target};
use vigil_core::input::eip681::{
    AmountError, ContractCall, Eip681Error, Handling, MAX_URI_LEN, PaymentRequest, RequestKind,
    parse,
};

const RECIPIENT: Address = address!("0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359");
const TOKEN: Address = address!("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
const OTHER: Address = address!("0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB");

fn wei(n: u128) -> U256 {
    U256::from(n)
}

fn native_value(request: &PaymentRequest) -> Option<U256> {
    match request.kind {
        RequestKind::Native { value } => value,
        _ => None,
    }
}

#[test]
fn plain_payment_with_exponent_value() {
    let request =
        parse("ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359?value=2.014e18").unwrap();
    assert_eq!(request.target, Target::Address(RECIPIENT));
    assert_eq!(request.chain_id, None);
    assert_eq!(native_value(&request), Some(wei(2_014_000_000_000_000_000)));
    assert_eq!(request.handling(), Handling::Prefill);
}

#[test]
fn plain_payment_without_parameters() {
    let request = parse("ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359").unwrap();
    assert_eq!(request.kind, RequestKind::Native { value: None });
    assert_eq!(request.gas_limit, None);
    assert_eq!(request.gas_price, None);
}

#[test]
fn pay_prefix_and_chain_id() {
    let request =
        parse("ethereum:pay-0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359@137?value=1e18").unwrap();
    assert_eq!(request.target, Target::Address(RECIPIENT));
    assert_eq!(request.chain_id, Some(137));
    assert_eq!(native_value(&request), Some(wei(1_000_000_000_000_000_000)));
}

#[test]
fn scheme_is_case_insensitive() {
    assert!(parse("ETHEREUM:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359").is_ok());
}

#[test]
fn gas_parameters() {
    let request = parse(
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359?value=1&gasLimit=21000&gasPrice=1.5e9",
    )
    .unwrap();
    assert_eq!(request.gas_limit, Some(wei(21_000)));
    assert_eq!(request.gas_price, Some(wei(1_500_000_000)));

    let request = parse("ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359?gas=50000").unwrap();
    assert_eq!(request.gas_limit, Some(wei(50_000)));
}

#[test]
fn gas_and_gas_limit_together_are_ambiguous() {
    assert_eq!(
        parse("ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359?gas=1&gasLimit=1"),
        Err(Eip681Error::ConflictingGasLimit)
    );
}

#[test]
fn erc20_transfer() {
    let request = parse(
        "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed@1/transfer?address=0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB&uint256=1.5e6",
    )
    .unwrap();
    assert_eq!(request.target, Target::Address(TOKEN));
    assert_eq!(request.chain_id, Some(1));
    assert_eq!(
        request.kind,
        RequestKind::Erc20Transfer {
            recipient: Target::Address(OTHER),
            amount: Some(wei(1_500_000)),
        }
    );
    assert_eq!(request.handling(), Handling::Prefill);
}

#[test]
fn erc20_transfer_to_unresolved_ens_name() {
    let request = parse(
        "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/transfer?address=alice.eth&uint256=1",
    )
    .unwrap();
    let RequestKind::Erc20Transfer {
        recipient: Target::Ens(name),
        ..
    } = request.kind
    else {
        panic!("expected a transfer to an ENS name");
    };
    assert_eq!(name.as_str(), "alice.eth");
}

#[test]
fn erc20_transfer_needs_a_recipient() {
    assert_eq!(
        parse("ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/transfer?uint256=1"),
        Err(Eip681Error::MissingRecipient)
    );
}

#[test]
fn erc20_token_must_be_an_address_not_a_name() {
    assert_eq!(
        parse("ethereum:usdc.eth/transfer?address=0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB"),
        Err(Eip681Error::TokenNotAddress)
    );
}

#[test]
fn erc20_transfer_rejects_other_arguments() {
    assert_eq!(
        parse(
            "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/transfer?address=alice.eth&bytes=0x00"
        ),
        Err(Eip681Error::UnexpectedParameter)
    );
}

#[test]
fn transfer_that_also_sends_ether_needs_the_full_flow() {
    let request = parse(
        "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/transfer?address=alice.eth&uint256=1&value=1",
    )
    .unwrap();
    assert_eq!(request.handling(), Handling::RequiresFullSigningFlow);
    let RequestKind::ContractCall(call) = request.kind else {
        panic!("expected a contract call");
    };
    assert_eq!(call.function, "transfer");
    assert_eq!(call.value, Some(wei(1)));
}

#[test]
fn other_function_calls_are_parsed_and_need_the_full_flow() {
    let request = parse(
        "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed@1/approve?address=0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB&uint256=1e77",
    )
    .unwrap();
    assert_eq!(request.handling(), Handling::RequiresFullSigningFlow);
    assert_eq!(
        request.kind,
        RequestKind::ContractCall(ContractCall {
            function: "approve".to_owned(),
            value: None,
            arguments: vec![
                (
                    "address".to_owned(),
                    "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB".to_owned()
                ),
                ("uint256".to_owned(), "1e77".to_owned()),
            ],
        })
    );
}

#[test]
fn function_call_arguments_must_be_printable_ascii() {
    assert_eq!(
        parse("ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/setName?string=a%E2%80%AEb"),
        Err(Eip681Error::InvalidArgument)
    );
    assert_eq!(
        parse("ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/setName?Not-A-Type=1"),
        Err(Eip681Error::InvalidArgument)
    );
}

#[test]
fn invalid_function_names_are_rejected() {
    for uri in [
        "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/1approve",
        "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/",
        "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/a/b",
        "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/appr%6Fve",
    ] {
        assert_eq!(parse(uri), Err(Eip681Error::InvalidFunctionName), "{uri}");
    }
}

#[test]
fn lowercase_and_uppercase_addresses_have_no_checksum_to_check() {
    let lower = parse("ethereum:0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359").unwrap();
    let upper = parse("ethereum:0xFB6916095CA1DF60BB79CE92CE3EA74C37C5D359").unwrap();
    assert_eq!(lower.target, Target::Address(RECIPIENT));
    assert_eq!(upper.target, Target::Address(RECIPIENT));
}

#[test]
fn mixed_case_with_wrong_checksum_is_rejected() {
    assert_eq!(
        parse("ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d35A"),
        Err(Eip681Error::Target(AddressError::ChecksumMismatch))
    );
    assert_eq!(
        parse(
            "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/transfer?address=0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6Fb"
        ),
        Err(Eip681Error::Target(AddressError::ChecksumMismatch))
    );
}

#[test]
fn malformed_addresses_are_rejected() {
    for uri in [
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d3",
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d35900",
        "ethereum:0xgB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
        "ethereum:0XfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    ] {
        assert_eq!(
            parse(uri),
            Err(Eip681Error::Target(AddressError::InvalidAddress)),
            "{uri}"
        );
    }
}

#[test]
fn ens_target_is_returned_unresolved() {
    let request = parse("ethereum:vitalik.eth?value=1").unwrap();
    let Target::Ens(name) = request.target else {
        panic!("expected an ENS name");
    };
    assert_eq!(name.as_str(), "vitalik.eth");
}

#[test]
fn unicode_ens_names_are_kept_for_display_checks() {
    let request = parse("ethereum:%D0%B0pple.eth").unwrap();
    let Target::Ens(name) = request.target else {
        panic!("expected an ENS name");
    };
    assert_eq!(name.as_str(), "\u{430}pple.eth");
}

#[test]
fn invalid_ens_names_are_rejected() {
    for uri in [
        "ethereum:",
        "ethereum:vitalik",
        "ethereum:Vitalik.eth",
        "ethereum:vitalik..eth",
        "ethereum:.eth",
        "ethereum:vita%E2%80%AElik.eth",
        "ethereum:vita%00lik.eth",
    ] {
        assert_eq!(
            parse(uri),
            Err(Eip681Error::Target(AddressError::InvalidEnsName)),
            "{uri}"
        );
    }
    let long_label = format!("ethereum:{}.eth", "a".repeat(64));
    assert_eq!(
        parse(&long_label),
        Err(Eip681Error::Target(AddressError::InvalidEnsName))
    );
}

#[test]
fn other_schemes_are_rejected() {
    for uri in [
        "bitcoin:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
        "ethereum//0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
        "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
        "",
    ] {
        assert_eq!(parse(uri), Err(Eip681Error::NotEthereumUri), "{uri}");
    }
}

#[test]
fn whitespace_controls_and_fragments_are_rejected() {
    for uri in [
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359 ",
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359\n",
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359#value=1",
    ] {
        assert_eq!(parse(uri), Err(Eip681Error::InvalidCharacter), "{uri:?}");
    }
}

#[test]
fn chain_id_rules() {
    for uri in [
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359@0",
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359@01",
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359@",
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359@-1",
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359@18446744073709551616",
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359@1@2",
    ] {
        assert_eq!(parse(uri), Err(Eip681Error::InvalidChainId), "{uri}");
    }
    let max = parse("ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359@18446744073709551615");
    assert_eq!(max.map(|r| r.chain_id), Ok(Some(u64::MAX)));
}

fn value_of(raw: &str) -> Result<Option<U256>, Eip681Error> {
    parse(&format!(
        "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359?value={raw}"
    ))
    .map(|request| native_value(&request))
}

#[test]
fn amount_grammar() {
    assert_eq!(value_of("0"), Ok(Some(U256::ZERO)));
    assert_eq!(value_of("1500"), Ok(Some(wei(1500))));
    assert_eq!(value_of("1.5e3"), Ok(Some(wei(1500))));
    assert_eq!(value_of("1.50e1"), Ok(Some(wei(15))));
    assert_eq!(value_of("15E1"), Ok(Some(wei(150))));
    assert_eq!(value_of("0e9999"), Ok(Some(U256::ZERO)));
    assert_eq!(
        value_of("1%65%31%38"),
        Ok(Some(wei(1_000_000_000_000_000_000)))
    );
    assert_eq!(
        value_of("115792089237316195423570985008687907853269984665640564039457584007913129639935"),
        Ok(Some(U256::MAX))
    );
}

#[test]
fn amounts_must_be_whole_base_units() {
    for raw in ["1.5", "1.05e1", "0.1"] {
        assert_eq!(
            value_of(raw),
            Err(Eip681Error::InvalidAmount(AmountError::NotInteger)),
            "{raw}"
        );
    }
}

#[test]
fn amounts_that_do_not_fit_u256_are_rejected() {
    for raw in [
        "1e78",
        "115792089237316195423570985008687907853269984665640564039457584007913129639936",
        "1e99999",
    ] {
        assert_eq!(
            value_of(raw),
            Err(Eip681Error::InvalidAmount(AmountError::Overflow)),
            "{raw}"
        );
    }
}

#[test]
fn malformed_amounts_are_rejected() {
    for raw in [
        "", "-1", "+1", "1e", "1.", ".5", "0x10", "1e+5", "1e-5", "1_000", "1.5.5", "1e123456",
    ] {
        assert_eq!(
            value_of(raw),
            Err(Eip681Error::InvalidAmount(AmountError::Malformed)),
            "{raw}"
        );
    }
}

#[test]
fn query_rules() {
    let base = "ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
    assert_eq!(
        parse(&format!("{base}?value=1&value=2")),
        Err(Eip681Error::DuplicateParameter("value"))
    );
    assert_eq!(
        parse(&format!("{base}?amount=1")),
        Err(Eip681Error::UnexpectedParameter)
    );
    assert_eq!(
        parse(&format!("{base}?uint256=1")),
        Err(Eip681Error::UnexpectedParameter)
    );
    for query in ["?", "?value", "?=1", "?value=1&", "?&value=1", "?value=1=2"] {
        assert_eq!(
            parse(&format!("{base}{query}")),
            Err(Eip681Error::MalformedQuery),
            "{query}"
        );
    }
    for query in ["?value=%", "?value=%4", "?value=%G1", "?value=%FF"] {
        assert_eq!(
            parse(&format!("{base}{query}")),
            Err(Eip681Error::InvalidPercentEncoding),
            "{query}"
        );
    }
}

#[test]
fn input_size_is_capped() {
    let base = "ethereum:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed/f?";
    let too_many = format!("{base}{}", vec!["uint8=1"; 17].join("&"));
    assert_eq!(parse(&too_many), Err(Eip681Error::TooManyParameters));

    let padding = "0".repeat(MAX_URI_LEN);
    let too_long = format!("ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359?value={padding}");
    assert_eq!(parse(&too_long), Err(Eip681Error::TooLong));
}

fn checksummed(bytes: [u8; 20]) -> String {
    Address::from(bytes).to_checksum(None)
}

proptest! {
    #[test]
    fn never_panics_on_arbitrary_text(input in "\\PC{0,300}") {
        let _ = parse(&input);
    }

    #[test]
    fn never_panics_on_near_valid_input(
        tail in "[0-9a-zA-Z@/?&=%.:\\-]{0,200}",
    ) {
        let _ = parse(&format!("ethereum:{tail}"));
        let _ = parse(&format!("ethereum:0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359{tail}"));
    }

    #[test]
    fn plain_payment_round_trips(
        bytes in any::<[u8; 20]>(),
        lower in any::<bool>(),
        chain_id in 1u64..,
        value in any::<[u8; 32]>(),
    ) {
        let value = U256::from_be_bytes(value);
        let target = if lower {
            format!("{:#x}", Address::from(bytes))
        } else {
            checksummed(bytes)
        };
        let request = parse(&format!("ethereum:{target}@{chain_id}?value={value}")).unwrap();
        prop_assert_eq!(request.target, Target::Address(Address::from(bytes)));
        prop_assert_eq!(request.chain_id, Some(chain_id));
        prop_assert_eq!(request.kind, RequestKind::Native { value: Some(value) });
    }

    #[test]
    fn exponent_form_matches_plain_form(mantissa in any::<u64>(), exponent in 0u32..=50) {
        let expected = U256::from(mantissa).checked_mul(U256::from(10u8).pow(U256::from(exponent)));
        let parsed = value_of(&format!("{mantissa}e{exponent}"));
        match expected {
            Some(expected) => prop_assert_eq!(parsed, Ok(Some(expected))),
            None => prop_assert_eq!(parsed, Err(Eip681Error::InvalidAmount(AmountError::Overflow))),
        }
    }
}

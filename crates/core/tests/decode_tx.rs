#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    clippy::cast_possible_truncation,
    reason = "test code asserts by panicking"
)]

mod common;

use alloy_primitives::{Address, U256, address};
use common::*;
use vigil_core::decode::{
    DecodeContext, ReasonCode, Refusal, Severity, Summary, decode_transaction,
};

fn refused(r: Result<Summary, Refusal>) -> Vec<ReasonCode> {
    r.expect_err("must be refused").reasons
}

fn addr_bytes(a: Address) -> Vec<u8> {
    rlp_bytes(a.as_slice())
}

fn eip1559(chain: u64, to: Option<Address>, value: u64, data: &[u8]) -> Vec<u8> {
    let body = rlp_list(&[
        rlp_u(chain),
        rlp_u(7u64),
        rlp_u(1_000_000_000u64),
        rlp_u(30_000_000_000u64),
        rlp_u(100_000u64),
        to.map_or_else(|| rlp_bytes(&[]), addr_bytes),
        rlp_u(value),
        rlp_bytes(data),
        rlp_list(&[]),
    ]);
    [vec![0x02], body].concat()
}

#[test]
fn eip155_spec_example_decodes() {
    let summary = decode_transaction(&ctx(1), &hex_fixture("eip155_spec_example.hex")).unwrap();
    let text = texts(&summary);
    assert!(text.contains("Network: Ethereum"));
    assert!(text.contains("Sends 1 ETH to"));
    assert!(text.contains(&address!("3535353535353535353535353535353535353535").to_string()));
    assert!(text.contains("21000"));
    assert_eq!(summary.severity(), Severity::Info);
}

#[test]
fn eip155_example_on_another_chain_is_refused() {
    let r = decode_transaction(&ctx(137), &hex_fixture("eip155_spec_example.hex"));
    assert_eq!(refused(r), vec![ReasonCode::ChainIdMismatch]);
}

#[test]
fn legacy_without_chain_id_is_refused() {
    let r = decode_transaction(&ctx(1), &hex_fixture("legacy_pre_eip155.hex"));
    assert_eq!(refused(r), vec![ReasonCode::PreEip155]);
}

#[test]
fn legacy_with_signature_fields_is_malformed() {
    let tx = rlp_list(&[
        rlp_u(9u64),
        rlp_u(1u64),
        rlp_u(21_000u64),
        addr_bytes(VITALIK),
        rlp_u(1u64),
        rlp_bytes(&[]),
        rlp_u(1u64),
        rlp_u(5u64),
        rlp_u(6u64),
    ]);
    assert_eq!(
        refused(decode_transaction(&ctx(1), &tx)),
        vec![ReasonCode::MalformedInput]
    );
}

#[test]
fn eip1559_transfer_to_contract_shows_the_decoded_call() {
    let tx = eip1559(1, Some(USDC), 0, &transfer_data(VITALIK, 1_000_000));
    let summary = decode_transaction(&ctx(1), &tx).unwrap();
    let text = texts(&summary);
    assert!(text.contains("1000000 base units"));
    assert!(text.contains(&VITALIK.to_string()));
    assert!(text.contains(&USDC.to_string()));
    assert!(text.contains("at most 0.003 ETH"));
    assert!(text.contains("at up to 30 gwei per gas"));
    assert_eq!(summary.severity(), Severity::Info);
}

#[test]
fn eip1559_native_transfer() {
    let tx = eip1559(10, Some(VITALIK), 5, &[]);
    let text = texts(&decode_transaction(&ctx(10), &tx).unwrap());
    assert!(text.contains("Sends 0.000000000000000005 ETH"));
    assert!(text.contains(&VITALIK.to_string()));
}

#[test]
fn eip1559_chain_mismatch_is_refused() {
    let tx = eip1559(1, Some(VITALIK), 5, &[]);
    assert_eq!(
        refused(decode_transaction(&ctx(8453), &tx)),
        vec![ReasonCode::ChainIdMismatch]
    );
}

#[test]
fn drainer_approve_is_flagged() {
    let data = hex_fixture("erc20_approve_max.hex");
    let summary = decode_transaction(&ctx(1), &eip1559(1, Some(USDC), 0, &data)).unwrap();
    assert!(summary.reasons().contains(&ReasonCode::UnlimitedApproval));
}

#[test]
fn contract_creation_is_a_caution() {
    let summary = decode_transaction(&ctx(1), &eip1559(1, None, 0, &[0x60, 0x80])).unwrap();
    assert_eq!(summary.reasons(), vec![ReasonCode::ContractCreation]);
    assert_eq!(summary.severity(), Severity::Caution);
}

#[test]
fn unknown_calldata_is_shown_raw() {
    let summary = decode_transaction(
        &ctx(1),
        &eip1559(1, Some(USDC), 0, &[0xde, 0xad, 0xbe, 0xef, 1]),
    )
    .unwrap();
    assert!(summary.reasons().contains(&ReasonCode::UnknownCalldata));
    assert!(texts(&summary).contains("0xdeadbeef01"));
}

#[test]
fn access_list_transaction_decodes() {
    let access = rlp_list(&[rlp_list(&[
        addr_bytes(USDC),
        rlp_list(&[rlp_bytes(&[7u8; 32])]),
    ])]);
    let body = rlp_list(&[
        rlp_u(1u64),
        rlp_u(0u64),
        rlp_u(1_000_000_000u64),
        rlp_u(21_000u64),
        addr_bytes(VITALIK),
        rlp_u(1u64),
        rlp_bytes(&[]),
        access,
    ]);
    let tx = [vec![0x01], body].concat();
    assert!(decode_transaction(&ctx(1), &tx).is_ok());
    assert_eq!(
        refused(decode_transaction(&ctx(5), &tx)),
        vec![ReasonCode::ChainIdMismatch]
    );
}

#[test]
fn access_list_with_short_storage_key_is_malformed() {
    let access = rlp_list(&[rlp_list(&[
        addr_bytes(USDC),
        rlp_list(&[rlp_bytes(&[7u8; 31])]),
    ])]);
    let body = rlp_list(&[
        rlp_u(1u64),
        rlp_u(0u64),
        rlp_u(1u64),
        rlp_u(21_000u64),
        addr_bytes(VITALIK),
        rlp_u(1u64),
        rlp_bytes(&[]),
        access,
    ]);
    assert_eq!(
        refused(decode_transaction(&ctx(1), &[vec![0x01], body].concat())),
        vec![ReasonCode::MalformedInput]
    );
}

#[test]
fn blob_and_unknown_types_are_unsupported() {
    for first in [0x03u8, 0x05, 0x7f] {
        assert_eq!(
            refused(decode_transaction(&ctx(1), &[first, 0xc0])),
            vec![ReasonCode::UnsupportedTransactionType]
        );
    }
}

#[test]
fn empty_trailing_and_oversized_inputs() {
    assert_eq!(
        refused(decode_transaction(&ctx(1), &[])),
        vec![ReasonCode::MalformedInput]
    );
    let mut tx = eip1559(1, Some(VITALIK), 1, &[]);
    tx.push(0);
    assert_eq!(
        refused(decode_transaction(&ctx(1), &tx)),
        vec![ReasonCode::MalformedInput]
    );
    let big = vec![0x02; 200_000];
    assert_eq!(
        refused(decode_transaction(&ctx(1), &big)),
        vec![ReasonCode::InputTooLarge]
    );
}

#[test]
fn non_canonical_integers_are_malformed() {
    let body = rlp_list(&[
        rlp_bytes(&[0, 1]),
        rlp_u(0u64),
        rlp_u(1u64),
        rlp_u(1u64),
        rlp_u(21_000u64),
        addr_bytes(VITALIK),
        rlp_u(1u64),
        rlp_bytes(&[]),
        rlp_list(&[]),
    ]);
    assert_eq!(
        refused(decode_transaction(&ctx(1), &[vec![0x02], body].concat())),
        vec![ReasonCode::MalformedInput]
    );
}

const DELEGATE: Address = address!("00000000000000000000000000000000DeaDBeef");

fn set_code_tx(auth_chain: u64, delegate: Address) -> Vec<u8> {
    let auth = rlp_list(&[
        rlp_u(auth_chain),
        addr_bytes(delegate),
        rlp_u(3u64),
        rlp_u(1u64),
        rlp_u(11u64),
        rlp_u(12u64),
    ]);
    let body = rlp_list(&[
        rlp_u(1u64),
        rlp_u(0u64),
        rlp_u(1u64),
        rlp_u(30u64),
        rlp_u(100_000u64),
        addr_bytes(VITALIK),
        rlp_u(0u64),
        rlp_bytes(&[]),
        rlp_list(&[]),
        rlp_list(&[auth]),
    ]);
    [vec![0x04], body].concat()
}

#[test]
fn eip7702_to_unlisted_delegate_is_refused() {
    let tx = set_code_tx(1, DELEGATE);
    assert_eq!(
        refused(decode_transaction(&ctx(1), &tx)),
        vec![ReasonCode::Eip7702NotAllowed]
    );
}

#[test]
fn eip7702_to_allowed_delegate_is_a_caution() {
    let allow = [DELEGATE];
    let ctx = DecodeContext {
        chain_id: 1,
        now: 1_796_688_000,
        signer: alloy_primitives::Address::ZERO,
        eip7702_allow_list: &allow,
    };
    let summary = decode_transaction(&ctx, &set_code_tx(1, DELEGATE)).unwrap();
    assert!(summary.reasons().contains(&ReasonCode::Eip7702Delegation));
    assert!(!summary.reasons().contains(&ReasonCode::Eip7702AnyChain));
    assert_eq!(summary.severity(), Severity::Caution);
}

#[test]
fn eip7702_any_chain_authorization_is_called_out() {
    let allow = [DELEGATE];
    let ctx = DecodeContext {
        chain_id: 1,
        now: 1_796_688_000,
        signer: alloy_primitives::Address::ZERO,
        eip7702_allow_list: &allow,
    };
    let summary = decode_transaction(&ctx, &set_code_tx(0, DELEGATE)).unwrap();
    assert!(summary.reasons().contains(&ReasonCode::Eip7702AnyChain));
}

#[test]
fn eip7702_for_another_chain_is_refused() {
    let allow = [DELEGATE];
    let ctx = DecodeContext {
        chain_id: 1,
        now: 1_796_688_000,
        signer: alloy_primitives::Address::ZERO,
        eip7702_allow_list: &allow,
    };
    assert_eq!(
        refused(decode_transaction(&ctx, &set_code_tx(10, DELEGATE))),
        vec![ReasonCode::ChainIdMismatch]
    );
}

#[test]
fn eip7702_clearing_a_delegation_is_allowed() {
    let summary = decode_transaction(&ctx(1), &set_code_tx(1, Address::ZERO)).unwrap();
    assert_eq!(summary.severity(), Severity::Info);
}

#[test]
fn fee_overflow_is_malformed_not_a_panic() {
    let body = rlp_list(&[
        rlp_u(1u64),
        rlp_u(0u64),
        rlp_u(1u64),
        rlp_u(U256::MAX),
        rlp_u(u64::MAX),
        addr_bytes(VITALIK),
        rlp_u(0u64),
        rlp_bytes(&[]),
        rlp_list(&[]),
    ]);
    assert_eq!(
        refused(decode_transaction(&ctx(1), &[vec![0x02], body].concat())),
        vec![ReasonCode::MalformedInput]
    );
}

#[test]
fn native_amounts_use_the_chain_symbol_and_keep_every_digit() {
    let tx = eip1559(137, Some(VITALIK), 1_234_567_890_123_456_789, &[]);
    let text = texts(&decode_transaction(&ctx(137), &tx).unwrap());
    assert!(text.contains("Sends 1.234567890123456789 POL to"));
    // A network without a known symbol keeps the raw amount rather than guessing a unit.
    let tx = eip1559(999_999, Some(VITALIK), 7, &[]);
    let text = texts(&decode_transaction(&ctx(999_999), &tx).unwrap());
    assert!(text.contains("Sends 7 wei to"));
}

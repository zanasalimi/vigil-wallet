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
    Arg, Call, ReasonCode, SafeAdminFn, Severity, Summary, SummaryKind, decode_calldata,
    describe_call, selectors as s,
};

fn describe(data: &[u8], target: Option<Address>) -> Summary {
    let mut summary = Summary::new(SummaryKind::Transaction);
    describe_call(&ctx(1), &decode_calldata(data), target, &mut summary);
    summary
}

#[test]
fn selector_constants_match_their_signatures() {
    let table: &[([u8; 4], &str)] = &[
        (s::TRANSFER, "transfer(address,uint256)"),
        (s::TRANSFER_FROM, "transferFrom(address,address,uint256)"),
        (s::APPROVE, "approve(address,uint256)"),
        (s::INCREASE_ALLOWANCE, "increaseAllowance(address,uint256)"),
        (s::SET_APPROVAL_FOR_ALL, "setApprovalForAll(address,bool)"),
        (s::AUTHORIZE_OPERATOR, "authorizeOperator(address)"),
        (s::REVOKE_OPERATOR, "revokeOperator(address)"),
        (
            s::ERC721_SAFE_TRANSFER_FROM,
            "safeTransferFrom(address,address,uint256)",
        ),
        (
            s::ERC721_SAFE_TRANSFER_FROM_DATA,
            "safeTransferFrom(address,address,uint256,bytes)",
        ),
        (
            s::ERC1155_SAFE_TRANSFER_FROM,
            "safeTransferFrom(address,address,uint256,uint256,bytes)",
        ),
        (
            s::ERC1155_SAFE_BATCH_TRANSFER_FROM,
            "safeBatchTransferFrom(address,address,uint256[],uint256[],bytes)",
        ),
        (s::MULTICALL, "multicall(bytes[])"),
        (s::MULTICALL_DEADLINE, "multicall(uint256,bytes[])"),
        (
            s::MULTICALL_PREVIOUS_BLOCKHASH,
            "multicall(bytes32,bytes[])",
        ),
        (s::MULTICALL3_AGGREGATE, "aggregate((address,bytes)[])"),
        (
            s::MULTICALL3_TRY_AGGREGATE,
            "tryAggregate(bool,(address,bytes)[])",
        ),
        (
            s::MULTICALL3_AGGREGATE3,
            "aggregate3((address,bool,bytes)[])",
        ),
        (
            s::MULTICALL3_AGGREGATE3_VALUE,
            "aggregate3Value((address,bool,uint256,bytes)[])",
        ),
        (
            s::PERMIT2_APPROVE,
            "approve(address,address,uint160,uint48)",
        ),
        (
            s::PERMIT2_INVALIDATE_NONCES,
            "invalidateNonces(address,address,uint48)",
        ),
        (
            s::PERMIT2_PERMIT_SINGLE,
            "permit(address,((address,uint160,uint48,uint48),address,uint256),bytes)",
        ),
        (
            s::PERMIT2_PERMIT_BATCH,
            "permit(address,((address,uint160,uint48,uint48)[],address,uint256),bytes)",
        ),
        (
            s::PERMIT2_TRANSFER_FROM,
            "transferFrom(address,address,uint160,address)",
        ),
        (
            s::PERMIT2_TRANSFER_FROM_BATCH,
            "transferFrom((address,address,uint160,address)[])",
        ),
        (s::SAFE_MULTI_SEND, "multiSend(bytes)"),
        (s::SAFE_ENABLE_MODULE, "enableModule(address)"),
        (s::SAFE_DISABLE_MODULE, "disableModule(address,address)"),
        (s::SAFE_SET_GUARD, "setGuard(address)"),
        (s::SAFE_SET_FALLBACK_HANDLER, "setFallbackHandler(address)"),
        (s::SAFE_CHANGE_THRESHOLD, "changeThreshold(uint256)"),
        (
            s::SAFE_ADD_OWNER_WITH_THRESHOLD,
            "addOwnerWithThreshold(address,uint256)",
        ),
        (s::SAFE_REMOVE_OWNER, "removeOwner(address,address,uint256)"),
        (s::SAFE_SWAP_OWNER, "swapOwner(address,address,address)"),
    ];
    for (constant, signature) in table {
        assert_eq!(*constant, selector(signature), "{signature}");
    }
}

#[test]
fn erc20_transfer_fixture() {
    let call = decode_calldata(&hex_fixture("erc20_transfer.hex"));
    assert_eq!(
        call,
        Call::Transfer {
            to: VITALIK,
            amount: U256::from(1_000_000u64)
        }
    );
    let summary = describe(&hex_fixture("erc20_transfer.hex"), Some(USDC));
    assert_eq!(summary.severity(), Severity::Info);
    assert!(texts(&summary).contains("1000000 base units"));
    assert!(texts(&summary).contains(&VITALIK.to_string()));
}

#[test]
fn unlimited_approval_fixture_is_marked() {
    let data = hex_fixture("erc20_approve_max.hex");
    assert_eq!(
        decode_calldata(&data),
        Call::Approve {
            spender: ROUTER,
            value: U256::MAX
        }
    );
    let summary = describe(&data, Some(USDC));
    assert!(summary.reasons().contains(&ReasonCode::UnlimitedApproval));
    assert!(texts(&summary).contains("unlimited"));
    assert_eq!(summary.severity(), Severity::Caution);
}

#[test]
fn amount_at_two_pow_128_is_worded_unlimited_but_one_below_is_not() {
    let at = U256::ONE << 128;
    let data = call(s::APPROVE, &[word_addr(ROUTER), word_u(at)]);
    assert!(texts(&describe(&data, None)).contains("unlimited"));
    let data = call(s::APPROVE, &[word_addr(ROUTER), word_u(at - U256::ONE)]);
    let below = describe(&data, None);
    assert!(!texts(&below).contains("unlimited"));
    // Still a caution: an amount that large drains the balance whatever the text calls it.
    assert!(below.reasons().contains(&ReasonCode::UnlimitedApproval));
}

// Where the caution starts depends on the token: a trillion whole units of a listed token,
// 2^96 of any other.
#[test]
fn a_broad_approval_is_flagged_from_the_line_of_its_token() {
    let flagged = |token, value: U256| {
        let data = call(s::APPROVE, &[word_addr(ROUTER), word_u(value)]);
        describe(&data, Some(token))
            .reasons()
            .contains(&ReasonCode::UnlimitedApproval)
    };
    let trillion_usdc = U256::from(10).pow(U256::from(18));
    assert!(!flagged(USDC, trillion_usdc - U256::ONE));
    assert!(flagged(USDC, trillion_usdc));
    assert!(!flagged(ROUTER, (U256::ONE << 96) - U256::ONE));
    assert!(flagged(ROUTER, U256::ONE << 96));
}

#[test]
fn approve_zero_is_a_revoke() {
    let data = call(s::APPROVE, &[word_addr(ROUTER), word_u(0u64)]);
    let summary = describe(&data, None);
    assert_eq!(summary.severity(), Severity::Info);
    assert!(texts(&summary).contains("Sets the approval of"));
}

#[test]
fn approve_zero_on_a_listed_token_reads_as_plain_removal() {
    let data = call(s::APPROVE, &[word_addr(ROUTER), word_u(0u64)]);
    let listed = address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
    let text = texts(&describe(&data, Some(listed)));
    assert!(text.contains(&format!("Removes the allowance of {ROUTER}")));
    assert!(!text.contains("NFT"));
}

#[test]
fn approve_zero_keeps_the_nft_warning_when_the_contract_is_not_listed() {
    let data = call(s::APPROVE, &[word_addr(ROUTER), word_u(0u64)]);
    for target in [None, Some(ROUTER)] {
        let text = texts(&describe(&data, target));
        assert!(
            text.contains("On an NFT contract this approves"),
            "{target:?}"
        );
    }
}

#[test]
fn increase_allowance_and_transfer_from() {
    let data = call(s::INCREASE_ALLOWANCE, &[word_addr(ROUTER), word_u(7u64)]);
    assert_eq!(
        decode_calldata(&data),
        Call::IncreaseAllowance {
            spender: ROUTER,
            added: U256::from(7u64)
        }
    );
    let data = call(
        s::TRANSFER_FROM,
        &[word_addr(VITALIK), word_addr(ROUTER), word_u(9u64)],
    );
    assert_eq!(
        decode_calldata(&data),
        Call::TransferFrom {
            from: VITALIK,
            to: ROUTER,
            value: U256::from(9u64)
        }
    );
}

#[test]
fn set_approval_for_all_true_and_false() {
    let on = hex_fixture("set_approval_for_all.hex");
    assert_eq!(
        decode_calldata(&on),
        Call::SetApprovalForAll {
            operator: ROUTER,
            approved: true
        }
    );
    let summary = describe(&on, Some(WETH));
    assert!(summary.reasons().contains(&ReasonCode::ApprovalForAll));

    let off = call(s::SET_APPROVAL_FOR_ALL, &[word_addr(ROUTER), word_u(0u64)]);
    assert_eq!(describe(&off, None).severity(), Severity::Info);
}

#[test]
fn erc777_operator_calls_are_a_grant_and_a_revoke() {
    let grant = call(s::AUTHORIZE_OPERATOR, &[word_addr(ROUTER)]);
    assert_eq!(
        decode_calldata(&grant),
        Call::AuthorizeOperator { operator: ROUTER }
    );
    let summary = describe(&grant, Some(WETH));
    assert!(summary.reasons().contains(&ReasonCode::ApprovalForAll));

    let revoke = call(s::REVOKE_OPERATOR, &[word_addr(ROUTER)]);
    assert_eq!(
        decode_calldata(&revoke),
        Call::RevokeOperator { operator: ROUTER }
    );
    assert_eq!(describe(&revoke, Some(WETH)).severity(), Severity::Info);
}

// Contracts built before Solidity 0.8 read these words the way the original ABI decoder does:
// padding is ignored and any non-zero bool is true. The sheet must show what such a contract
// would do, and mark the encoding as one a modern contract would reject.
fn assert_non_canonical(data: &[u8], inner: &Call) {
    assert_eq!(
        decode_calldata(data),
        Call::NonCanonical(Box::new(inner.clone()))
    );
    let summary = describe(data, Some(USDC));
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::NonCanonicalCalldata)
    );
    assert_eq!(summary.severity(), Severity::Red);
}

#[test]
fn non_boolean_flag_is_read_as_true_and_marked_non_canonical() {
    let data = call(s::SET_APPROVAL_FOR_ALL, &[word_addr(ROUTER), word_u(2u64)]);
    assert_non_canonical(
        &data,
        &Call::SetApprovalForAll {
            operator: ROUTER,
            approved: true,
        },
    );
    let text = texts(&describe(&data, Some(USDC)));
    assert!(text.contains(&ROUTER.to_string()), "{text}");
}

#[test]
fn address_word_with_dirty_high_bytes_is_read_by_its_low_bytes_and_marked_non_canonical() {
    let mut dirty = word_addr(VITALIK);
    dirty[0] = 1;
    let data = call(s::TRANSFER, &[dirty, word_u(1u64)]);
    assert_non_canonical(
        &data,
        &Call::Transfer {
            to: VITALIK,
            amount: U256::from(1u64),
        },
    );
}

#[test]
fn a_non_canonical_call_inside_a_multicall_is_still_marked() {
    let mut dirty = word_addr(ROUTER);
    dirty[11] = 0x80;
    let data = uniswap_multicall(&[call(s::APPROVE, &[dirty, word_u(U256::MAX)])]);
    let summary = describe(&data, Some(USDC));
    assert!(
        summary
            .reasons()
            .contains(&ReasonCode::NonCanonicalCalldata)
    );
    assert!(texts(&summary).contains(&ROUTER.to_string()));
}

#[test]
fn erc721_safe_transfer_variants() {
    let data = call(
        s::ERC721_SAFE_TRANSFER_FROM,
        &[word_addr(VITALIK), word_addr(ROUTER), word_u(42u64)],
    );
    assert_eq!(
        decode_calldata(&data),
        Call::Erc721SafeTransferFrom {
            from: VITALIK,
            to: ROUTER,
            token_id: U256::from(42u64),
            data: vec![]
        }
    );
    let mut with_data = call(
        s::ERC721_SAFE_TRANSFER_FROM_DATA,
        &[
            word_addr(VITALIK),
            word_addr(ROUTER),
            word_u(42u64),
            word_u(128u64),
        ],
    );
    with_data.extend(abi_bytes(&[1, 2, 3]));
    assert_eq!(
        decode_calldata(&with_data),
        Call::Erc721SafeTransferFrom {
            from: VITALIK,
            to: ROUTER,
            token_id: U256::from(42u64),
            data: vec![1, 2, 3]
        }
    );
}

#[test]
fn erc1155_single_and_batch() {
    let mut single = call(
        s::ERC1155_SAFE_TRANSFER_FROM,
        &[
            word_addr(VITALIK),
            word_addr(ROUTER),
            word_u(5u64),
            word_u(3u64),
            word_u(160u64),
        ],
    );
    single.extend(abi_bytes(&[]));
    assert!(matches!(
        decode_calldata(&single),
        Call::Erc1155SafeTransferFrom { .. }
    ));

    let mut batch = call(
        s::ERC1155_SAFE_BATCH_TRANSFER_FROM,
        &[
            word_addr(VITALIK),
            word_addr(ROUTER),
            word_u(160u64),
            word_u(256u64),
            word_u(352u64),
        ],
    );
    batch.extend([word_u(2u64), word_u(1u64), word_u(2u64)].concat());
    batch.extend([word_u(2u64), word_u(10u64), word_u(20u64)].concat());
    batch.extend(abi_bytes(&[]));
    assert_eq!(
        decode_calldata(&batch),
        Call::Erc1155SafeBatchTransferFrom {
            from: VITALIK,
            to: ROUTER,
            ids: vec![U256::from(1u64), U256::from(2u64)],
            amounts: vec![U256::from(10u64), U256::from(20u64)],
        }
    );
}

#[test]
fn erc1155_batch_with_mismatched_lengths_is_unknown() {
    let mut batch = call(
        s::ERC1155_SAFE_BATCH_TRANSFER_FROM,
        &[
            word_addr(VITALIK),
            word_addr(ROUTER),
            word_u(160u64),
            word_u(256u64),
            word_u(352u64),
        ],
    );
    batch.extend([word_u(2u64), word_u(1u64), word_u(2u64)].concat());
    batch.extend([word_u(1u64), word_u(10u64)].concat());
    batch.extend(vec![0u8; 96]);
    assert!(matches!(decode_calldata(&batch), Call::Unknown { .. }));
}

#[test]
fn unknown_selector_shows_raw_data() {
    let data = hex_fixture("erc20_transfer.hex");
    let mut data = data;
    data[0] = 0xde;
    let summary = describe(&data, Some(USDC));
    assert_eq!(summary.reasons(), vec![ReasonCode::UnknownCalldata]);
    assert_eq!(summary.severity(), Severity::Caution);
    assert!(texts(&summary).contains("0xde059cbb"));
}

#[test]
fn short_and_empty_calldata() {
    assert_eq!(decode_calldata(&[]), Call::Empty);
    assert_eq!(
        decode_calldata(&[1, 2]),
        Call::Unknown {
            selector: None,
            data: vec![1, 2]
        }
    );
    assert!(matches!(
        decode_calldata(&s::TRANSFER),
        Call::Unknown { .. }
    ));
}

#[test]
fn uniswap_multicall_shows_every_inner_call() {
    let inner = [
        call(s::APPROVE, &[word_addr(ROUTER), word_u(U256::MAX)]),
        transfer_data(VITALIK, 5),
    ];
    let data = uniswap_multicall(&inner);
    let Call::Multicall { calls } = decode_calldata(&data) else {
        panic!("not a multicall")
    };
    assert_eq!(calls.len(), 2);
    assert!(matches!(calls[0].call, Call::Approve { .. }));
    let summary = describe(&data, Some(USDC));
    assert!(summary.reasons().contains(&ReasonCode::UnlimitedApproval));
}

#[test]
fn multicall_with_deadline_and_blockhash_variants() {
    let inner = abi_bytes_array(&[transfer_data(VITALIK, 1)]);
    let mut with_deadline = call(
        s::MULTICALL_DEADLINE,
        &[word_u(1_900_000_000u64), word_u(64u64)],
    );
    with_deadline.extend(inner.clone());
    assert!(
        matches!(decode_calldata(&with_deadline), Call::Multicall { calls } if calls.len() == 1)
    );
    let mut with_hash = call(
        s::MULTICALL_PREVIOUS_BLOCKHASH,
        &[vec![7u8; 32], word_u(64u64)],
    );
    with_hash.extend(inner);
    assert!(matches!(decode_calldata(&with_hash), Call::Multicall { calls } if calls.len() == 1));
}

fn aggregate3(entries: &[(Address, bool, Vec<u8>)]) -> Vec<u8> {
    let encoded: Vec<Vec<u8>> = entries
        .iter()
        .map(|(target, allow, data)| {
            let mut e = word_addr(*target);
            e.extend(word_u(u64::from(*allow)));
            e.extend(word_u(96u64));
            e.extend(abi_bytes(data));
            e
        })
        .collect();
    let mut out = call(
        s::MULTICALL3_AGGREGATE3,
        &[word_u(32u64), word_u(entries.len())],
    );
    let mut offset = entries.len() * 32;
    for e in &encoded {
        out.extend(word_u(offset));
        offset += e.len();
    }
    for e in encoded {
        out.extend(e);
    }
    out
}

#[test]
fn multicall3_aggregate3_carries_targets() {
    let data = aggregate3(&[
        (
            USDC,
            false,
            call(s::APPROVE, &[word_addr(ROUTER), word_u(U256::MAX)]),
        ),
        (WETH, true, transfer_data(VITALIK, 1)),
    ]);
    let Call::Multicall { calls } = decode_calldata(&data) else {
        panic!("not a multicall")
    };
    assert_eq!(calls[0].target, Some(USDC));
    assert_eq!(calls[1].target, Some(WETH));
    assert!(matches!(calls[1].call, Call::Transfer { .. }));
    let text = texts(&describe(&data, Some(MULTICALL3)));
    assert!(text.contains(&USDC.to_string()) && text.contains("unlimited"));
}

#[test]
fn multicall3_aggregate_and_aggregate3_value() {
    let item = |value: Option<u64>| {
        let mut e = word_addr(USDC);
        let mut head = 0usize;
        if let Some(v) = value {
            e.extend(word_u(0u64));
            e.extend(word_u(v));
            head = 2;
        }
        e.extend(word_u((2 + head) * 32));
        e.extend(abi_bytes(&transfer_data(VITALIK, 1)));
        e
    };
    let wrap = |sel, e: Vec<u8>| {
        let mut out = call(sel, &[word_u(32u64), word_u(1u64), word_u(32u64)]);
        out.extend(e);
        out
    };
    let plain = wrap(s::MULTICALL3_AGGREGATE, item(None));
    assert!(
        matches!(decode_calldata(&plain), Call::Multicall { calls } if calls[0].value.is_none())
    );
    let with_value = wrap(s::MULTICALL3_AGGREGATE3_VALUE, item(Some(9)));
    assert!(matches!(
        decode_calldata(&with_value),
        Call::Multicall { calls } if calls[0].value == Some(U256::from(9u64))
    ));
}

fn nest(levels: usize, leaf: Vec<u8>) -> Vec<u8> {
    (0..levels).fold(leaf, |inner, _| uniswap_multicall(&[inner]))
}

fn leaf_of(call: &Call) -> &Call {
    match call {
        Call::Multicall { calls } => calls.first().map_or(call, |n| leaf_of(&n.call)),
        other => other,
    }
}

#[test]
fn nesting_up_to_depth_three_is_decoded() {
    let data = nest(3, transfer_data(VITALIK, 1));
    assert!(matches!(
        leaf_of(&decode_calldata(&data)),
        Call::Transfer { .. }
    ));
}

#[test]
fn nesting_past_depth_three_is_red() {
    let data = nest(4, transfer_data(VITALIK, 1));
    assert_eq!(leaf_of(&decode_calldata(&data)), &Call::TooDeep);
    let summary = describe(&data, None);
    assert_eq!(summary.severity(), Severity::Red);
    assert!(summary.reasons().contains(&ReasonCode::NestedTooDeep));
}

#[test]
fn deep_nesting_of_hostile_depth_does_not_overflow_the_stack() {
    let data = nest(500, transfer_data(VITALIK, 1));
    assert_eq!(leaf_of(&decode_calldata(&data)), &Call::TooDeep);
}

#[test]
fn multicall_with_absurd_array_length_is_unknown() {
    let mut data = call(s::MULTICALL, &[word_u(32u64), word_u(u64::MAX)]);
    data.extend(vec![0u8; 64]);
    assert!(matches!(decode_calldata(&data), Call::Unknown { .. }));
}

#[test]
fn permit2_approve_flags_unlimited_and_far_expiry() {
    let data = call(
        s::PERMIT2_APPROVE,
        &[
            word_addr(USDC),
            word_addr(ROUTER),
            word_u((U256::ONE << 160) - U256::ONE),
            word_u((1u64 << 48) - 1),
        ],
    );
    assert!(matches!(
        decode_calldata(&data),
        Call::Permit2Approve { .. }
    ));
    let reasons = describe(&data, Some(PERMIT2)).reasons();
    assert!(reasons.contains(&ReasonCode::UnlimitedApproval));
    assert!(reasons.contains(&ReasonCode::FarExpiry));
}

#[test]
fn permit2_invalidate_nonces_names_the_token_and_spender_it_cancels() {
    let data = call(
        s::PERMIT2_INVALIDATE_NONCES,
        &[word_addr(USDC), word_addr(ROUTER), word_u(65_535u64)],
    );
    assert_eq!(
        decode_calldata(&data),
        Call::Permit2InvalidateNonces {
            token: USDC,
            spender: ROUTER,
            new_nonce: 65_535,
        }
    );
    let summary = describe(&data, Some(PERMIT2));
    assert!(summary.reasons().is_empty());
    let text = format!("{summary:?}");
    assert!(
        text.contains("Cancels every Permit2 signature you gave"),
        "{text}"
    );
    assert!(text.contains(&ROUTER.to_string()) && text.contains(&USDC.to_string()));
}

#[test]
fn a_permit2_revoke_says_it_removes_the_allowance() {
    let data = call(
        s::PERMIT2_APPROVE,
        &[
            word_addr(USDC),
            word_addr(ROUTER),
            word_u(0u64),
            word_u(0u64),
        ],
    );
    let text = format!("{:?}", describe(&data, Some(PERMIT2)));
    assert!(
        text.contains("Removes the Permit2 allowance of") && !text.contains("base units"),
        "{text}"
    );
    // Sent anywhere else, the same bytes are not called a removal.
    let elsewhere = format!("{:?}", describe(&data, Some(ROUTER)));
    assert!(!elsewhere.contains("Removes"), "{elsewhere}");
}

#[test]
fn permit2_invalidate_nonces_wider_than_48_bits_is_non_canonical() {
    let data = call(
        s::PERMIT2_INVALIDATE_NONCES,
        &[word_addr(USDC), word_addr(ROUTER), word_u(1u64 << 48)],
    );
    assert!(matches!(decode_calldata(&data), Call::NonCanonical(_)));
}

#[test]
fn permit2_invalidate_nonces_sent_elsewhere_is_flagged_not_trusted() {
    let data = call(
        s::PERMIT2_INVALIDATE_NONCES,
        &[word_addr(USDC), word_addr(ROUTER), word_u(1u64)],
    );
    let reasons = describe(&data, Some(ROUTER)).reasons();
    assert!(reasons.contains(&ReasonCode::UnknownCalldata));
    assert!(
        describe(&data, None)
            .reasons()
            .contains(&ReasonCode::UnknownCalldata)
    );
}

#[test]
fn permit2_approve_with_values_wider_than_their_type_is_non_canonical() {
    let data = call(
        s::PERMIT2_APPROVE,
        &[
            word_addr(USDC),
            word_addr(ROUTER),
            word_u(U256::ONE << 160),
            word_u(1u64),
        ],
    );
    assert!(matches!(decode_calldata(&data), Call::NonCanonical(_)));
}

#[test]
fn permit2_permit_single_decodes_inline_struct() {
    let mut data = call(
        s::PERMIT2_PERMIT_SINGLE,
        &[
            word_addr(VITALIK),
            word_addr(USDC),
            word_u(500u64),
            word_u(1_900_000_000u64),
            word_u(0u64),
            word_addr(ROUTER),
            word_u(1_800_000_000u64),
            word_u(256u64),
        ],
    );
    data.extend(abi_bytes(&[0xaa; 65]));
    let Call::Permit2Permit {
        owner,
        details,
        spender,
        sig_deadline,
    } = decode_calldata(&data)
    else {
        panic!("not a permit")
    };
    assert_eq!((owner, spender), (VITALIK, ROUTER));
    assert_eq!(details[0].token, USDC);
    assert_eq!(details[0].expiration, 1_900_000_000);
    assert_eq!(sig_deadline, U256::from(1_800_000_000u64));
}

#[test]
fn permit2_permit_batch_decodes_details() {
    // owner, offset(struct), offset(signature); struct: offset(details), spender, sigDeadline
    let mut data = call(
        s::PERMIT2_PERMIT_BATCH,
        &[
            word_addr(VITALIK),
            word_u(96u64),
            word_u(96u64 + 96 + 32 + 2 * 128),
        ],
    );
    data.extend([word_u(96u64), word_addr(ROUTER), word_u(1_800_000_000u64)].concat());
    data.extend(word_u(2u64));
    for (token, amount) in [(USDC, 5u64), (WETH, 6u64)] {
        data.extend(
            [
                word_addr(token),
                word_u(amount),
                word_u(1_900_000_000u64),
                word_u(0u64),
            ]
            .concat(),
        );
    }
    data.extend(abi_bytes(&[1; 65]));
    let Call::Permit2Permit {
        details, spender, ..
    } = decode_calldata(&data)
    else {
        panic!("not a permit")
    };
    assert_eq!(spender, ROUTER);
    assert_eq!(details.len(), 2);
    assert_eq!(details[1].token, WETH);
    assert_eq!(details[1].amount, U256::from(6u64));
}

#[test]
fn permit2_transfer_from_single_and_batch() {
    let single = call(
        s::PERMIT2_TRANSFER_FROM,
        &[
            word_addr(VITALIK),
            word_addr(ROUTER),
            word_u(5u64),
            word_addr(USDC),
        ],
    );
    let Call::Permit2TransferFrom { transfers } = decode_calldata(&single) else {
        panic!("not a transfer")
    };
    assert_eq!(transfers.len(), 1);
    assert_eq!(transfers[0].token, USDC);

    let mut batch = call(
        s::PERMIT2_TRANSFER_FROM_BATCH,
        &[word_u(32u64), word_u(2u64)],
    );
    for token in [USDC, WETH] {
        batch.extend(
            [
                word_addr(VITALIK),
                word_addr(ROUTER),
                word_u(1u64),
                word_addr(token),
            ]
            .concat(),
        );
    }
    let Call::Permit2TransferFrom { transfers } = decode_calldata(&batch) else {
        panic!("not a transfer")
    };
    assert_eq!(
        transfers.iter().map(|t| t.token).collect::<Vec<_>>(),
        vec![USDC, WETH]
    );
}

fn multisend_entry(operation: u8, to: Address, value: u64, data: &[u8]) -> Vec<u8> {
    let mut e = vec![operation];
    e.extend_from_slice(to.as_slice());
    e.extend(word_u(value));
    e.extend(word_u(data.len()));
    e.extend_from_slice(data);
    e
}

fn multisend(entries: &[Vec<u8>]) -> Vec<u8> {
    let mut out = call(s::SAFE_MULTI_SEND, &[word_u(32u64)]);
    out.extend(abi_bytes(&entries.concat()));
    out
}

#[test]
fn multisend_lists_each_call_and_flags_inner_delegatecall() {
    let calls_only = multisend(&[multisend_entry(0, USDC, 0, &transfer_data(VITALIK, 1))]);
    let summary = describe(&calls_only, None);
    assert_eq!(summary.severity(), Severity::Info);

    let with_delegate = multisend(&[
        multisend_entry(0, USDC, 0, &transfer_data(VITALIK, 1)),
        multisend_entry(1, ROUTER, 0, &[]),
    ]);
    let Call::MultiSend { txs } = decode_calldata(&with_delegate) else {
        panic!("not a multisend")
    };
    assert_eq!(txs.len(), 2);
    let summary = describe(&with_delegate, None);
    assert_eq!(summary.severity(), Severity::Red);
    assert!(summary.reasons().contains(&ReasonCode::SafeDelegatecall));
    assert_eq!(
        summary.refusal_reasons(),
        vec![ReasonCode::SafeDelegatecall]
    );
}

#[test]
fn multisend_with_truncated_entry_is_unknown() {
    let mut bad = multisend_entry(0, USDC, 0, &transfer_data(VITALIK, 1));
    bad.truncate(bad.len() - 3);
    assert!(matches!(
        decode_calldata(&multisend(&[bad])),
        Call::Unknown { .. }
    ));
}

#[test]
fn safe_admin_selectors_are_red() {
    let a = word_addr(ROUTER);
    let cases: Vec<(&str, Vec<Vec<u8>>, SafeAdminFn)> = vec![
        (
            "enableModule(address)",
            vec![a.clone()],
            SafeAdminFn::EnableModule,
        ),
        (
            "disableModule(address,address)",
            vec![a.clone(), a.clone()],
            SafeAdminFn::DisableModule,
        ),
        ("setGuard(address)", vec![a.clone()], SafeAdminFn::SetGuard),
        (
            "setFallbackHandler(address)",
            vec![a.clone()],
            SafeAdminFn::SetFallbackHandler,
        ),
        (
            "changeThreshold(uint256)",
            vec![word_u(1u64)],
            SafeAdminFn::ChangeThreshold,
        ),
        (
            "addOwnerWithThreshold(address,uint256)",
            vec![a.clone(), word_u(2u64)],
            SafeAdminFn::AddOwnerWithThreshold,
        ),
        (
            "removeOwner(address,address,uint256)",
            vec![a.clone(), a.clone(), word_u(1u64)],
            SafeAdminFn::RemoveOwner,
        ),
        (
            "swapOwner(address,address,address)",
            vec![a.clone(), a.clone(), a],
            SafeAdminFn::SwapOwner,
        ),
    ];
    for (signature, words, function) in cases {
        let data = call(selector(signature), &words);
        let Call::SafeAdmin {
            function: got,
            args,
        } = decode_calldata(&data)
        else {
            panic!("{signature}")
        };
        assert_eq!(got, function);
        assert_eq!(args.len(), words.len());
        let summary = describe(&data, None);
        assert_eq!(summary.severity(), Severity::Red, "{signature}");
        assert_eq!(summary.reasons(), vec![ReasonCode::SafeAdminCall]);
    }
    let Call::SafeAdmin { args, .. } =
        decode_calldata(&call(s::SAFE_CHANGE_THRESHOLD, &[word_u(3u64)]))
    else {
        panic!()
    };
    assert_eq!(args, vec![Arg::Uint(U256::from(3u64))]);
}

#[test]
fn describe_uses_the_target_as_token_contract() {
    let text = texts(&describe(
        &transfer_data(VITALIK, 1),
        Some(address!("A0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48")),
    ));
    assert!(text.contains(&USDC.to_string()));
}

#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Drainer shapes that slip past the existing protections by changing one detail the attacker
//! controls: how a word is encoded, which transfer function moves the asset, what the order
//! is paid in, or how its price moves over time.

mod common;
mod policy_support;

use alloy_primitives::{Address, U256, address};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::policy::{
    MAX_RISK_SUBJECTS, PolicyOutcome, Prepared, ReasonCode as R, SignRequest, Verdict,
};

/// A contract nobody listed, standing in for one the attacker deployed a minute ago.
const JUNK: Address = address!("00000000000000000000000000000000DeaDBeef");

fn reasons(p: &Prepared) -> Vec<R> {
    match &p.outcome {
        PolicyOutcome::Allowed => vec![],
        PolicyOutcome::Caution { reasons }
        | PolicyOutcome::Blocked { reasons }
        | PolicyOutcome::Guarded { reasons } => reasons.clone(),
    }
}

fn blocked(p: &Prepared) -> bool {
    matches!(p.outcome, PolicyOutcome::Blocked { .. })
}

fn tx_to(to: Address, data: &[u8]) -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(CHAIN, Some(to), 0u64, data, 90_000, 3_000_000_000u64),
    }
}

fn risk_verdict(address: Address, role: &str, reasons: &[&str]) -> Verdict {
    verdict(&json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": address.to_checksum(None),
        "role": role,
        "level": "red",
        "kind": "eoa",
        "reasons": reasons,
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    }))
}

/// An address word with its twelve padding bytes set. Contracts built with the original ABI
/// decoder, the default before Solidity 0.8, mask the padding away and read the address.
fn dirty_address_word(a: Address) -> Vec<u8> {
    let mut word = common::word_addr(a);
    word[..12].fill(0xff);
    word
}

// Contracts built with the original ABI decoder read any non-zero word as `true`. Many of the
// most valuable NFT collections and older tokens were built that way, so a word of 2 grants
// exactly what a word of 1 does.
#[test]
fn an_operator_grant_with_a_loosely_encoded_bool_is_red_without_the_server() {
    let data = common::call(
        common::selector("setApprovalForAll(address,bool)"),
        &[common::word_addr(BOB), common::word_u(2u64)],
    );
    let p = run(&tx_to(JUNK, &data), &[], &context()).unwrap();
    assert!(
        blocked(&p),
        "setApprovalForAll(BOB, 2) grants BOB the whole collection on such a contract: {:?}",
        p.outcome
    );
}

#[test]
fn an_unlimited_approval_with_dirty_address_padding_is_red_without_the_server() {
    let data = common::call(
        common::selector("approve(address,uint256)"),
        &[dirty_address_word(BOB), common::word_u(U256::MAX)],
    );
    let p = run(&tx_to(JUNK, &data), &[], &context()).unwrap();
    assert!(
        blocked(&p),
        "approve(0xff..ff || BOB, max) is an unlimited approval to BOB on such a token: {:?}",
        p.outcome
    );
}

fn nft_transfer(signature: &str, extra: &[Vec<u8>]) -> SignRequest {
    let mut words = vec![
        common::word_addr(ALICE),
        common::word_addr(BOB),
        common::word_u(1u64),
    ];
    words.extend_from_slice(extra);
    tx_to(JUNK, &common::call(common::selector(signature), &words))
}

fn nft_outflow(request: &SignRequest, standard: &str) -> Verdict {
    verdict(&body_for(
        request,
        json!([{
            "standard": standard,
            "token": JUNK.to_checksum(None),
            "token_id": "1",
            "amount": "-1"
        }]),
    ))
}

#[test]
fn a_red_verdict_about_the_recipient_of_an_nft_transfer_blocks_it() {
    let request = nft_transfer("safeTransferFrom(address,address,uint256)", &[]);
    let simulation = nft_outflow(&request, "erc721");
    let recipient = risk_verdict(BOB, "recipient", &["phishing_address"]);
    let p = run(&request, &[simulation, recipient], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::PhishingAddress),
        "the server named BOB a phishing address and the NFT goes to BOB: {:?}",
        p.outcome
    );
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn a_red_verdict_about_the_recipient_of_an_erc1155_transfer_blocks_it() {
    let request = nft_transfer(
        "safeTransferFrom(address,address,uint256,uint256,bytes)",
        &[
            common::word_u(1u64),
            common::word_u(160u64),
            common::word_u(0u64),
        ],
    );
    let simulation = nft_outflow(&request, "erc1155");
    let recipient = risk_verdict(BOB, "recipient", &["phishing_address"]);
    let p = run(&request, &[simulation, recipient], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::PhishingAddress),
        "the server named BOB a phishing address and the tokens go to BOB: {:?}",
        p.outcome
    );
    assert!(blocked(&p), "{:?}", p.outcome);
}

#[test]
fn an_nft_transfer_lists_its_recipient_so_the_app_asks_about_it() {
    let request = nft_transfer("safeTransferFrom(address,address,uint256)", &[]);
    let p = run(&request, &[], &context()).unwrap();
    let names_bob = p.summary.calls.iter().any(|c| {
        c.args
            .iter()
            .any(|a| a.path == "to" && a.value == BOB.to_string())
    });
    assert!(
        names_bob,
        "the app picks risk subjects from the listed calls, so BOB must appear there: {:?}",
        p.summary.calls
    );
}

fn seaport(offer: Value, consideration: Value) -> SignRequest {
    let mut v: Value = serde_json::from_str(&common::json_fixture("seaport_listing.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN.to_string());
    v["message"]["offerer"] = json!(ALICE.to_string());
    v["message"]["startTime"] = json!("0");
    v["message"]["endTime"] = json!((NOW + 3_600).to_string());
    v["message"]["offer"] = offer;
    v["message"]["consideration"] = consideration;
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

fn valuable_nft() -> Value {
    json!([{
        "itemType": "2",
        "token": "0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D",
        "identifierOrCriteria": "1234",
        "startAmount": "1",
        "endAmount": "1"
    }])
}

#[test]
fn a_listing_paid_only_in_an_erc1155_the_attacker_minted_pays_nothing() {
    let request = seaport(
        valuable_nft(),
        json!([{
            "itemType": "3",
            "token": JUNK.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1",
            "endAmount": "1",
            "recipient": ALICE.to_string()
        }]),
    );
    let p = run(&request, &[], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::OrderNoPayment) && blocked(&p),
        "one unit of a token id anyone can mint is no payment: {:?}",
        p.outcome
    );
}

#[test]
fn a_listing_paid_only_in_an_nft_of_an_unknown_collection_pays_nothing() {
    let request = seaport(
        valuable_nft(),
        json!([{
            "itemType": "2",
            "token": JUNK.to_string(),
            "identifierOrCriteria": "7",
            "startAmount": "1",
            "endAmount": "1",
            "recipient": ALICE.to_string()
        }]),
    );
    let p = run(&request, &[], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::OrderNoPayment) && blocked(&p),
        "an NFT of a collection the attacker deployed is no payment: {:?}",
        p.outcome
    );
}

// Seaport moves every amount in a straight line from `startAmount` at `startTime` to
// `endAmount` at `endTime`. With a start time long past, the order already pays close to its
// end amount the moment it is signed, whatever the start amount says.
#[test]
fn a_listing_whose_price_falls_to_one_wei_shows_what_it_pays_at_the_end() {
    let request = seaport(
        valuable_nft(),
        json!([{
            "itemType": "0",
            "token": Address::ZERO.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "100000000000000000000",
            "endAmount": "1",
            "recipient": ALICE.to_string()
        }]),
    );
    let p = run(&request, &[], &context()).unwrap();
    let order = p
        .summary
        .typed_data
        .as_ref()
        .unwrap()
        .order
        .as_ref()
        .unwrap();
    let shown = order.gets[0].amount.as_ref().unwrap().raw.clone();
    assert!(
        shown == "1" || blocked(&p),
        "the sheet says the offerer gets {shown} wei, but a filler can pay almost nothing: {:?}",
        p.outcome
    );
}

#[test]
fn a_listing_whose_offer_grows_shows_the_most_it_gives() {
    let request = seaport(
        json!([{
            "itemType": "1",
            "token": USDC.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1",
            "endAmount": "1000000000000",
        }]),
        json!([{
            "itemType": "0",
            "token": Address::ZERO.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1000000000000000000",
            "endAmount": "1000000000000000000",
            "recipient": ALICE.to_string()
        }]),
    );
    let p = run(&request, &[], &context()).unwrap();
    let order = p
        .summary
        .typed_data
        .as_ref()
        .unwrap()
        .order
        .as_ref()
        .unwrap();
    let shown = order.gives[0].amount.as_ref().unwrap().raw.clone();
    assert!(
        shown == "1000000000000" || blocked(&p),
        "the sheet says the offerer gives {shown} base units, but the order grows to a million USDC: {:?}",
        p.outcome
    );
}

// The app chooses which verdicts reach the core, and a recipient it leaves out costs nothing:
// a bundle that drops the server's phishing verdict, or a batch with more addresses than the
// app asks about, turns a red send into a green one.
#[test]
fn a_token_send_with_no_verdict_about_its_recipient_is_not_allowed_outright() {
    let request = token_send(USDC, 5);
    let simulation = verdict(&body_for(&request, json!([erc20_delta(USDC, "-5")])));
    let p = run(&request, &[simulation], &context()).unwrap();
    assert!(
        !matches!(p.outcome, PolicyOutcome::Allowed),
        "nobody checked BOB, yet the sheet shows the send as verified: {:?}",
        p.outcome
    );
}

// Contracts built before Solidity 0.5 do not check the calldata size: missing bytes read as
// zero. WETH9 is one. An approval whose trailing zero bytes are cut off is the same unlimited
// approval to such a contract, and must not fall back to "unknown calldata".
#[test]
fn an_unlimited_approval_with_its_trailing_zero_bytes_cut_off_is_red_without_the_server() {
    let mut data = common::selector("approve(address,uint256)").to_vec();
    data.extend(common::word_addr(BOB));
    data.push(0x80);
    let p = run(&tx_to(JUNK, &data), &[], &context()).unwrap();
    assert!(
        blocked(&p),
        "a pre-0.5 token reads this as approve(BOB, 2^255): {:?}",
        p.outcome
    );
}

// The app asks about the target of a plain native send, and the core exempts its recipient
// for that reason. A bundle that drops the target's verdict, or a lookup that fails, must
// then not leave the send looking checked.
#[test]
fn a_native_send_with_no_verdict_about_its_target_is_not_allowed_outright() {
    let (request, simulation) = matching_native(5);
    let p = run_unasked(&request, &[simulation], &context()).unwrap();
    assert!(
        !matches!(p.outcome, PolicyOutcome::Allowed),
        "nobody checked BOB, yet the native send is shown as verified: {:?}",
        p.outcome
    );
}

#[test]
fn a_permit2_permit_lists_its_spender_so_the_app_asks_about_it() {
    const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");
    let mut data =
        common::selector("permit(address,((address,uint160,uint48,uint48),address,uint256),bytes)")
            .to_vec();
    for word in [
        common::word_addr(ALICE),
        common::word_addr(USDC),
        common::word_u(5u64),
        common::word_u(NOW + 600),
        common::word_u(0u64),
        common::word_addr(BOB),
        common::word_u(NOW + 600),
        common::word_u(8u64 * 32),
        common::word_u(0u64),
    ] {
        data.extend(word);
    }
    let p = run(&tx_to(PERMIT2, &data), &[], &context()).unwrap();
    let names_bob = p
        .summary
        .calls
        .iter()
        .flat_map(|c| &c.args)
        .any(|a| a.path == "spender" && a.value.parse::<Address>().ok() == Some(BOB));
    assert!(
        names_bob,
        "the core requires a spender verdict for BOB, but the app only asks about listed calls: {:?}",
        p.summary.calls
    );
}

// Seaport moves an ERC-20 item with `transferFrom(from, to, amount)` and accepts a call that
// returns nothing, which is exactly how an ERC-721 contract answers. An "ERC-20" item naming
// an NFT collection therefore moves the NFT whose id is the amount, through the conduit the
// holder approved for listing. Dressed this way a listing reads as a bid of an unknown token.
#[test]
fn a_bid_paid_in_an_nft_collection_posing_as_a_token_is_red() {
    let request = seaport(
        json!([{
            "itemType": "1",
            "token": "0xBC4CA0EdA7647A8aB7C2061c2E118A18a936f13D",
            "identifierOrCriteria": "0",
            "startAmount": "1234",
            "endAmount": "1234"
        }]),
        json!([{
            "itemType": "2",
            "token": JUNK.to_string(),
            "identifierOrCriteria": "7",
            "startAmount": "1",
            "endAmount": "1",
            "recipient": ALICE.to_string()
        }]),
    );
    let p = run(&request, &[], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::OrderNoPayment) && blocked(&p),
        "an unlisted token offered for an NFT the attacker minted can be the user's NFT #1234: {:?}",
        p.outcome
    );
}

const COLLECTION: Address = address!("BC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");
const SEAPORT: Address = address!("0000000000000068F116a894984e2DB1123eB395");

/// A bid: ALICE pays `wei` of native currency for NFT #7 of `COLLECTION`.
fn bid(wei: &str) -> SignRequest {
    seaport(
        json!([{
            "itemType": "0",
            "token": Address::ZERO.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": wei,
            "endAmount": wei
        }]),
        json!([{
            "itemType": "2",
            "token": COLLECTION.to_string(),
            "identifierOrCriteria": "7",
            "startAmount": "1",
            "endAmount": "1",
            "recipient": ALICE.to_string()
        }]),
    )
}

// A bid pays coin out of the holder's balance, and nothing about the collection it names is
// simulated. A look-alike or freshly deployed collection makes the payment a loss, so the
// collection has to be established before the order is signed, like the spender of a permit.
#[test]
fn a_bid_for_a_collection_nobody_checked_is_blocked() {
    let p = run(&bid("1000"), &[target_with(SEAPORT, &[])], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::RiskIncomplete) && blocked(&p),
        "{:?}",
        p.outcome
    );
}

#[test]
fn a_bid_for_a_collection_with_findings_is_blocked() {
    let verdicts = [
        target_with(SEAPORT, &[]),
        target_with(COLLECTION, &["unverified_contract"]),
    ];
    let p = run(&bid("1000"), &verdicts, &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::UnverifiedContract) && blocked(&p),
        "{:?}",
        p.outcome
    );
}

#[test]
fn a_bid_for_a_checked_collection_is_only_an_offchain_order() {
    let verdicts = [target_with(SEAPORT, &[]), target_with(COLLECTION, &[])];
    let p = run(&bid("1000"), &verdicts, &context()).unwrap();
    assert!(
        !blocked(&p) && reasons(&p).contains(&R::OffchainOrder),
        "{:?}",
        p.outcome
    );
}

#[test]
fn a_listing_needs_no_verdict_about_the_collection_it_gives_away() {
    let request = seaport(
        valuable_nft(),
        json!([{
            "itemType": "0",
            "token": Address::ZERO.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1000",
            "endAmount": "1000",
            "recipient": ALICE.to_string()
        }]),
    );
    let p = run(&request, &[target_with(SEAPORT, &[])], &context()).unwrap();
    assert!(!reasons(&p).contains(&R::RiskIncomplete), "{:?}", p.outcome);
}

fn party(n: u64) -> Address {
    let mut bytes = [0u8; 20];
    bytes[12..].copy_from_slice(&(n + 0x1000).to_be_bytes());
    Address::from(bytes)
}

fn pays_recipients(count: u64) -> SignRequest {
    let payments: Vec<Vec<u8>> = (0..count)
        .map(|n| common::transfer_data(party(n), 1))
        .collect();
    tx_to(USDC, &common::uniswap_multicall(&payments))
}

// The app asks the server about at most `MAX_RISK_SUBJECTS` addresses. A batch of that many
// harmless payments followed by a flagged one would never have the flagged one asked about, so
// the core never lets a request that names more parties through.
#[test]
fn a_batch_naming_more_parties_than_the_app_asks_about_is_blocked() {
    let at_the_cap = pays_recipients(MAX_RISK_SUBJECTS as u64 - 1);
    let p = run(&at_the_cap, &[], &context()).unwrap();
    assert!(!reasons(&p).contains(&R::TooManyParties), "{:?}", p.outcome);

    let over = pays_recipients(MAX_RISK_SUBJECTS as u64);
    let p = run(&over, &[], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::TooManyParties) && blocked(&p),
        "{:?}",
        p.outcome
    );
}

#[test]
fn the_same_address_named_twice_counts_once() {
    let payments: Vec<Vec<u8>> = (0..2 * MAX_RISK_SUBJECTS as u64)
        .map(|_| common::transfer_data(party(0), 1))
        .collect();
    let request = tx_to(USDC, &common::uniswap_multicall(&payments));
    let p = run(&request, &[], &context()).unwrap();
    assert!(!reasons(&p).contains(&R::TooManyParties), "{:?}", p.outcome);
}

// The router reads address one as "the caller" only as the recipient of a swap. As the
// recipient of a plain transfer it is the account at address one, which is nobody's.
#[test]
fn the_router_caller_marker_is_exempt_only_as_a_swap_recipient() {
    let marker = address!("0000000000000000000000000000000000000001");
    let p = run(
        &tx_to(USDC, &common::transfer_data(marker, 5)),
        &[],
        &context(),
    )
    .unwrap();
    assert!(reasons(&p).contains(&R::RiskIncomplete), "{:?}", p.outcome);
}

// Seaport moves an ERC-721 item with `transferFrom(from, to, id)`, which a listed ERC-20 also
// answers: "NFT #1 of USDC" is one base unit of USDC. A bid that pays a real stablecoin for
// such an item gives the money away for dust, and a clean verdict about the token, which any
// well-known token earns, must not pass it off as a checked collection.
#[test]
fn a_bid_for_an_nft_of_a_listed_token_pays_for_dust() {
    let request = seaport(
        json!([{
            "itemType": "1",
            "token": USDC.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1000000000",
            "endAmount": "1000000000"
        }]),
        json!([{
            "itemType": "2",
            "token": USDC.to_string(),
            "identifierOrCriteria": "1",
            "startAmount": "1",
            "endAmount": "1",
            "recipient": ALICE.to_string()
        }]),
    );
    let verdicts = [target_with(SEAPORT, &[]), target_with(USDC, &[])];
    let p = run_unasked(&request, &verdicts, &context()).unwrap();
    assert!(
        blocked(&p),
        "1000 USDC offered for one base unit of USDC dressed as an NFT: {:?}",
        p.outcome
    );
}

// The 2^128 line only says where a number stops being a plausible exact amount; it is not
// where an approval stops being broad. 2^127 base units is more than the whole supply of every
// listed token, so to a spender nobody vouched for it drains the balance exactly as `max` does
// and must be judged the same way.
#[test]
fn an_approval_just_under_the_unlimited_line_to_an_unknown_spender_is_red() {
    let data = common::call(
        common::selector("approve(address,uint256)"),
        &[common::word_addr(BOB), common::word_u(U256::ONE << 127)],
    );
    let p = run(&tx_to(USDC, &data), &[], &context()).unwrap();
    assert!(
        blocked(&p),
        "approve(BOB, 2^127) on USDC gives an unvouched spender every USDC there is: {:?}",
        p.outcome
    );
}

// The dust floor is a fixed thousandth of a whole unit, not a share of what the order gives
// away. Stablecoins have no business in a Seaport listing, and an order that hands over a
// million USDC for a thousandth of an ether clears the floor while paying three dollars.
#[test]
fn an_order_selling_stablecoins_for_the_dust_floor_is_red() {
    let request = seaport(
        json!([{
            "itemType": "1",
            "token": USDC.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1000000000000",
            "endAmount": "1000000000000"
        }]),
        json!([{
            "itemType": "0",
            "token": Address::ZERO.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1000000000000000",
            "endAmount": "1000000000000000",
            "recipient": ALICE.to_string()
        }]),
    );
    let p = run_unasked(&request, &[target_with(SEAPORT, &[])], &context()).unwrap();
    assert!(
        blocked(&p),
        "1,000,000 USDC for 0.001 ETH is a gift with a number on it: {:?}",
        p.outcome
    );
}

const MULTICALL3: Address = address!("cA11bde05977b3631167028862bE2a173976CA11");

// A batch can forward coin as well as tokens. The decoder reads each entry's value and target,
// so an entry that pays coin to an address is a payment like a token transfer in the batch,
// and its recipient needs a verdict that counted before the sheet can call the request checked.
#[test]
fn coin_forwarded_by_a_batch_to_an_unchecked_address_is_incomplete() {
    let one_ether = U256::from(10u64).pow(U256::from(18u64));
    let mut entry = common::word_addr(JUNK);
    entry.extend(common::word_u(0u64));
    entry.extend(common::word_u(one_ether));
    entry.extend(common::word_u(128u64));
    entry.extend(common::abi_bytes(&[]));
    let mut data = common::call(
        common::selector("aggregate3Value((address,bool,uint256,bytes)[])"),
        &[
            common::word_u(32u64),
            common::word_u(1u64),
            common::word_u(32u64),
        ],
    );
    data.extend(entry);
    let request = SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: common::eip1559_tx(
            CHAIN,
            Some(MULTICALL3),
            one_ether,
            &data,
            90_000,
            3_000_000_000u64,
        ),
    };
    let p = run(&request, &[target_with(MULTICALL3, &[])], &context()).unwrap();
    assert!(
        reasons(&p).contains(&R::RiskIncomplete),
        "one ether forwarded to an address nobody was asked about: {:?}",
        p.outcome
    );
}

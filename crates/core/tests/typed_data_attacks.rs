#![allow(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    clippy::panic,
    reason = "test code asserts by panicking"
)]

//! Attacks on typed data and off-chain orders that the decoder and the policy let through.
//! Each test states the attack and fails while the gap is open.

mod common;
mod policy_support;

use alloy_primitives::{Address, address};
use policy_support::*;
use serde_json::{Value, json};
use vigil_core::decode::{ReasonCode, decode_personal_message, decode_typed_data};
use vigil_core::policy::{PolicyOutcome, Prepared, SignRequest, Verdict};

const SEAPORT: Address = address!("0000000000000068F116a894984e2DB1123eB395");
const PERMIT2: Address = address!("000000000022D473030F116dDEE9F6B43aC78BA3");
const COLLECTION: Address = address!("BC4CA0EdA7647A8aB7C2061c2E118A18a936f13D");
/// The UniswapX exclusive Dutch order reactor, a spender a risk engine has every reason to vouch for.
const REACTOR: Address = address!("6000da47483062A0D734Ba3dc7576Ce6A0B645C4");
const THIEF: Address = address!("00000000000000000000000000000000DeaDBeef");

fn blocked(p: &Prepared) -> bool {
    matches!(p.outcome, PolicyOutcome::Blocked { .. })
}

fn typed(v: &Value) -> SignRequest {
    SignRequest::TypedData {
        signer: SIGNER,
        chain_id: CHAIN,
        json: v.to_string().into_bytes(),
    }
}

fn seaport(start_time: u64, offer: Value, consideration: Value) -> SignRequest {
    let mut v: Value = serde_json::from_str(&common::json_fixture("seaport_listing.json")).unwrap();
    v["domain"]["chainId"] = json!(CHAIN.to_string());
    v["message"]["offerer"] = json!(ALICE.to_string());
    v["message"]["startTime"] = json!(start_time.to_string());
    v["message"]["endTime"] = json!((NOW + 3_600).to_string());
    v["message"]["offer"] = offer;
    v["message"]["consideration"] = consideration;
    typed(&v)
}

fn native_to_alice(start: &str, end: &str) -> Value {
    json!([{
        "itemType": "0",
        "token": Address::ZERO.to_string(),
        "identifierOrCriteria": "0",
        "startAmount": start,
        "endAmount": end,
        "recipient": ALICE.to_string()
    }])
}

fn blue_chip() -> Value {
    json!([{
        "itemType": "2",
        "token": COLLECTION.to_string(),
        "identifierOrCriteria": "1234",
        "startAmount": "1",
        "endAmount": "1"
    }])
}

fn seaport_checked() -> Vec<Verdict> {
    vec![target_with(SEAPORT, &[])]
}

// The drainer form of a listing: the sheet says "gives away NFT #1234 for 1 wei", an amount the
// app renders as 0.000000000000000001 ETH or rounds to 0. Nothing marks it red, so a user who
// was told this is a "sign in" confirms a caution and loses the NFT.
#[test]
fn seaport_listing_of_an_nft_for_one_wei_is_blocked() {
    let request = seaport(0, blue_chip(), native_to_alice("1", "1"));
    let p = run(&request, &seaport_checked(), &context()).unwrap();
    assert!(
        blocked(&p),
        "a listing for 1 wei is a gift, yet the outcome is {:?}",
        p.outcome
    );
}

// An order whose end price is near zero must be red. With a start time in the past
// the order is already near its end price the moment it is signed.
#[test]
fn seaport_listing_whose_price_decays_to_one_wei_is_blocked() {
    let request = seaport(
        0,
        blue_chip(),
        native_to_alice("100000000000000000000", "1"),
    );
    let p = run(&request, &seaport_checked(), &context()).unwrap();
    assert!(
        blocked(&p),
        "a price falling from 100 ETH to 1 wei pays nothing at fill time: {:?}",
        p.outcome
    );
}

// The same gift without an NFT: a million USDC for one wei of ETH. The decoder counts any
// non-zero native amount as payment.
#[test]
fn seaport_order_giving_a_million_usdc_for_one_wei_is_blocked() {
    let request = seaport(
        0,
        json!([{
            "itemType": "1",
            "token": USDC.to_string(),
            "identifierOrCriteria": "0",
            "startAmount": "1000000000000",
            "endAmount": "1000000000000"
        }]),
        native_to_alice("1", "1"),
    );
    let p = run(&request, &seaport_checked(), &context()).unwrap();
    assert!(
        blocked(&p),
        "a million USDC for 1 wei is not a trade: {:?}",
        p.outcome
    );
}

fn spender_ok(address: Address) -> Verdict {
    verdict(&json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": address.to_checksum(None),
        "role": "spender",
        "level": "green",
        "kind": "contract",
        "reasons": [],
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    }))
}

/// A UniswapX exclusive Dutch order: the user's USDC goes to whoever fills it, and the filler
/// must pay `outputs` in return. The witness is the whole trade.
fn uniswapx_order(output_amount: &str, output_recipient: Address) -> SignRequest {
    let deadline = (NOW + 600).to_string();
    let v = json!({
        "types": {
            "EIP712Domain": [
                {"name": "name", "type": "string"},
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "PermitWitnessTransferFrom": [
                {"name": "permitted", "type": "TokenPermissions"},
                {"name": "spender", "type": "address"},
                {"name": "nonce", "type": "uint256"},
                {"name": "deadline", "type": "uint256"},
                {"name": "witness", "type": "ExclusiveDutchOrder"}
            ],
            "TokenPermissions": [
                {"name": "token", "type": "address"},
                {"name": "amount", "type": "uint256"}
            ],
            "ExclusiveDutchOrder": [
                {"name": "info", "type": "OrderInfo"},
                {"name": "decayStartTime", "type": "uint256"},
                {"name": "decayEndTime", "type": "uint256"},
                {"name": "exclusiveFiller", "type": "address"},
                {"name": "exclusivityOverrideBps", "type": "uint256"},
                {"name": "inputToken", "type": "address"},
                {"name": "inputStartAmount", "type": "uint256"},
                {"name": "inputEndAmount", "type": "uint256"},
                {"name": "outputs", "type": "DutchOutput[]"}
            ],
            "OrderInfo": [
                {"name": "reactor", "type": "address"},
                {"name": "swapper", "type": "address"},
                {"name": "nonce", "type": "uint256"},
                {"name": "deadline", "type": "uint256"},
                {"name": "additionalValidationContract", "type": "address"},
                {"name": "additionalValidationData", "type": "bytes"}
            ],
            "DutchOutput": [
                {"name": "token", "type": "address"},
                {"name": "startAmount", "type": "uint256"},
                {"name": "endAmount", "type": "uint256"},
                {"name": "recipient", "type": "address"}
            ]
        },
        "primaryType": "PermitWitnessTransferFrom",
        "domain": {
            "name": "Permit2",
            "chainId": CHAIN.to_string(),
            "verifyingContract": PERMIT2.to_string()
        },
        "message": {
            "permitted": {"token": USDC.to_string(), "amount": "5000000000"},
            "spender": REACTOR.to_string(),
            "nonce": "1",
            "deadline": deadline,
            "witness": {
                "info": {
                    "reactor": REACTOR.to_string(),
                    "swapper": ALICE.to_string(),
                    "nonce": "1",
                    "deadline": deadline,
                    "additionalValidationContract": Address::ZERO.to_string(),
                    "additionalValidationData": "0x"
                },
                "decayStartTime": NOW.to_string(),
                "decayEndTime": (NOW + 60).to_string(),
                "exclusiveFiller": THIEF.to_string(),
                "exclusivityOverrideBps": "0",
                "inputToken": USDC.to_string(),
                "inputStartAmount": "5000000000",
                "inputEndAmount": "5000000000",
                "outputs": [{
                    "token": Address::ZERO.to_string(),
                    "startAmount": output_amount,
                    "endAmount": output_amount,
                    "recipient": output_recipient.to_string()
                }]
            }
        }
    });
    typed(&v)
}

fn reactor_checked() -> Vec<Verdict> {
    vec![spender_ok(REACTOR), target_with(PERMIT2, &[])]
}

// Permit2 lets the reactor pull 5,000 USDC once; what the user gets back is written only in the
// witness. Here it goes to the attacker, who fills the order and pays themselves. The sheet shows
// a trusted spender, a short deadline and a caution about "extra signed data".
#[test]
fn uniswapx_order_paying_its_output_to_someone_else_is_blocked() {
    let p = run(
        &uniswapx_order("2000000000000000000", THIEF),
        &reactor_checked(),
        &context(),
    )
    .unwrap();
    assert!(
        blocked(&p),
        "5,000 USDC leave for an output paid to {THIEF}: {:?}",
        p.outcome
    );
}

#[test]
fn uniswapx_order_whose_output_is_zero_is_blocked() {
    let p = run(&uniswapx_order("0", ALICE), &reactor_checked(), &context()).unwrap();
    assert!(
        blocked(&p),
        "5,000 USDC leave for nothing in return: {:?}",
        p.outcome
    );
}

fn dai_permit(expiry: &str) -> Value {
    json!({
        "types": {
            "EIP712Domain": [
                {"name": "name", "type": "string"},
                {"name": "version", "type": "string"},
                {"name": "chainId", "type": "uint256"},
                {"name": "verifyingContract", "type": "address"}
            ],
            "Permit": [
                {"name": "holder", "type": "address"},
                {"name": "spender", "type": "address"},
                {"name": "nonce", "type": "uint256"},
                {"name": "expiry", "type": "uint256"},
                {"name": "allowed", "type": "bool"}
            ]
        },
        "primaryType": "Permit",
        "domain": {
            "name": "Dai Stablecoin",
            "version": "1",
            "chainId": "1",
            "verifyingContract": "0x6B175474E89094C44Da98b954EedeAC495271d0F"
        },
        "message": {
            "holder": common::VITALIK.to_string(),
            "spender": THIEF.to_string(),
            "nonce": "0",
            "expiry": expiry,
            "allowed": true
        }
    })
}

// DAI's `permit` reads `expiry == 0` as "never expires". The sheet says the signature is valid
// until unix time 0, which reads as already dead, and no far-expiry flag is raised.
#[test]
fn dai_permit_with_expiry_zero_is_a_signature_that_never_expires() {
    let v = dai_permit("0");
    let summary = decode_typed_data(&common::ctx(1), v.to_string().as_bytes()).unwrap();
    assert!(
        summary.reasons().contains(&ReasonCode::FarExpiry),
        "DAI treats expiry 0 as forever: {:?}",
        summary.reasons()
    );
}

// Only amounts of 2^255 and above count as unlimited. 2^254 base units of any token is no
// less unlimited, and a permit with it reads as an exact amount.
#[test]
fn eip2612_permit_for_two_to_the_254_is_unlimited() {
    let mut v: Value = serde_json::from_str(&common::json_fixture("eip2612_permit.json")).unwrap();
    v["message"]["value"] = json!(format!("0x4{}", "0".repeat(63)));
    let summary = decode_typed_data(&common::ctx(1), v.to_string().as_bytes()).unwrap();
    assert!(
        summary.reasons().contains(&ReasonCode::UnlimitedApproval),
        "2^254 is unlimited for any real token: {:?}",
        summary.reasons()
    );
}

// Unicode's Default_Ignorable_Code_Point set renders as nothing. These members of it are not
// escaped, so they can split a word or a domain in a signed message without a trace.
#[test]
fn every_default_ignorable_character_in_a_message_is_escaped() {
    let missed: Vec<String> = [
        '\u{034F}',
        '\u{17B4}',
        '\u{17B5}',
        '\u{180B}',
        '\u{180C}',
        '\u{180D}',
        '\u{180F}',
        '\u{1BCA0}',
        '\u{1BCA3}',
        '\u{1D173}',
        '\u{1D17A}',
    ]
    .iter()
    .filter(|ch| {
        let text = format!("Sign in to app.uni{ch}swap.org");
        let summary = decode_personal_message(text.as_bytes()).unwrap();
        !summary.reasons().contains(&ReasonCode::ControlCharacters)
    })
    .map(|ch| format!("U+{:04X}", u32::from(*ch)))
    .collect();
    assert!(
        missed.is_empty(),
        "shown as nothing, not escaped: {missed:?}"
    );
}

// The domain name is shown on the sheet next to the contract. Escapes are applied, but the
// caution about hidden characters is not raised for it, unlike for any other signed string.
#[test]
fn hidden_characters_in_the_domain_name_raise_the_caution() {
    let mut v: Value = serde_json::from_str(&common::json_fixture("eip2612_permit.json")).unwrap();
    v["domain"]["name"] = json!("USD\u{202E}nioC");
    let summary = decode_typed_data(&common::ctx(1), v.to_string().as_bytes()).unwrap();
    assert!(
        summary.reasons().contains(&ReasonCode::ControlCharacters),
        "{:?}",
        summary.reasons()
    );
}

/// One NFT-shaped offer item naming a listed token. Seaport moves an ERC-721 item with
/// `transferFrom(offerer, recipient, identifier)` and ignores what the call returns, which is
/// exactly an ERC-20 transfer of `identifier` base units.
fn listed_token_as_nft(item_type: &str, identifier: &str) -> Value {
    json!([{
        "itemType": item_type,
        "token": USDC.to_string(),
        "identifierOrCriteria": identifier,
        "startAmount": "1",
        "endAmount": "1"
    }])
}

// The sheet reads "gives away NFT #1000000000000 of 0x1c7D...7238 for 0.01 ETH", a listing at
// an ordinary price, while the fill moves a million USDC through the conduit the user approved
// for bids. A listed token is never an NFT on the side the user gives either.
#[test]
fn seaport_listing_of_a_listed_token_as_an_nft_is_blocked() {
    let request = seaport(
        0,
        listed_token_as_nft("2", "1000000000000"),
        native_to_alice("10000000000000000", "10000000000000000"),
    );
    let p = run(&request, &seaport_checked(), &context()).unwrap();
    assert!(
        blocked(&p),
        "an 'NFT' of USDC is a million USDC for 0.01 ETH: {:?}",
        p.outcome
    );
}

// The criteria form is worse: criteria 0 lets the filler pick the identifier, so the filler
// takes the whole USDC balance as "any NFT of the collection".
#[test]
fn seaport_listing_of_any_nft_of_a_listed_token_is_blocked() {
    let request = seaport(
        0,
        listed_token_as_nft("4", "0"),
        native_to_alice("10000000000000000", "10000000000000000"),
    );
    let p = run(&request, &seaport_checked(), &context()).unwrap();
    assert!(
        blocked(&p),
        "the filler picks how much USDC 'any NFT of USDC' moves: {:?}",
        p.outcome
    );
}

#![allow(
    dead_code,
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "shared test helpers: each test binary uses a subset and asserts by panicking"
)]

//! Builders for policy tests: signed simulation verdicts and a default context.

use alloy_primitives::{Address, address};
use ed25519_dalek::SigningKey;
use serde_json::{Value, json};
use vigil_core::policy::{
    AssetInfo, PrepareInputs, Prepared, Requester, SignContext, SignError, SignRequest, Signer,
    Verdict, prepare,
};
use vigil_core::signed_response::{PinnedKey, ResponseHeader, TrustAnchor, sign_response};

pub const NOW: u64 = 1_796_688_000;
pub const CHAIN: u64 = 11_155_111;
pub const ALICE: Address = address!("00000000000000000000000000000000000A11cE");
pub const BOB: Address = address!("0000000000000000000000000000000000000B0b");
pub const USDC: Address = address!("1c7D4B196Cb0C7B01d743Fbc6116a902379C7238");
pub const SIGNER: Signer = Signer::Derived { index: 0 };
pub const REQUEST_HASH: [u8; 32] = [9; 32];
pub const BASE_FEE: u64 = 1_000_000_000;
pub const BLOCK_GAS: u64 = 60_000_000;

pub fn server_key() -> SigningKey {
    SigningKey::from_bytes(&[7u8; 32])
}

pub fn anchor() -> TrustAnchor {
    TrustAnchor::from_keys(vec![PinnedKey {
        public_key: server_key().verifying_key(),
        not_after: u64::MAX,
    }])
}

pub fn context() -> SignContext {
    SignContext {
        requester: Requester::Wallet,
        client_cautions: vec![],
        assets: vec![AssetInfo {
            token: USDC,
            symbol: "USDC".into(),
            decimals: 6,
            listed: true,
        }],
        head: None,
        l1_fee_estimate: None,
        intent: None,
        vaults: vec![],
        permit2_reads: vec![],
    }
}

pub fn native_send(value: u64) -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: super::common::eip1559_tx(CHAIN, Some(BOB), value, &[], 21_000, 3_000_000_000u64),
    }
}

pub fn transfer_data(to: Address, amount: u64) -> Vec<u8> {
    super::common::transfer_data(to, amount)
}

pub fn token_send(token: Address, amount: u64) -> SignRequest {
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: super::common::eip1559_tx(
            CHAIN,
            Some(token),
            0u64,
            &transfer_data(BOB, amount),
            60_000,
            3_000_000_000u64,
        ),
    }
}

/// `approve(BOB, 5)` on the token: a call the decoder understands and finds harmless.
pub fn contract_call() -> SignRequest {
    let data = super::common::call(
        super::common::selector("approve(address,uint256)"),
        &[super::common::word_addr(BOB), super::common::word_u(5u64)],
    );
    SignRequest::Transaction {
        signer: SIGNER,
        chain_id: CHAIN,
        tx: super::common::eip1559_tx(CHAIN, Some(USDC), 0u64, &data, 90_000, 3_000_000_000u64),
    }
}

pub fn digest_of(request: &SignRequest) -> [u8; 32] {
    vigil_core::policy::signing_digest(request)
}

/// A simulation body that matches a plain native send of `value` wei.
pub fn body_for(request: &SignRequest, deltas: Value) -> Value {
    json!({
        "verdict": "simulation",
        "digest": alloy_primitives::hex::encode(digest_of(request)),
        "from": ALICE.to_checksum(None),
        "status": "success",
        "revert_data": null,
        "gas_used": "21000",
        "base_fee_per_gas": BASE_FEE.to_string(),
        "block_gas_limit": BLOCK_GAS.to_string(),
        "deltas": deltas,
        "approvals": [],
        "risk_reasons": []
    })
}

/// `body` with the reasons the server's risk engine found.
pub fn with_risk(mut body: Value, reasons: &[&str]) -> Value {
    body["risk_reasons"] = json!(reasons);
    body
}

pub fn native_delta(amount: &str) -> Value {
    json!({"standard": "native", "token": null, "token_id": null, "amount": amount})
}

pub fn erc20_delta(token: Address, amount: &str) -> Value {
    json!({"standard": "erc20", "token": token.to_checksum(None), "token_id": null, "amount": amount})
}

pub fn header(chain_id: u64) -> ResponseHeader {
    ResponseHeader {
        chain_id,
        block_number: 100,
        issued_at: NOW - 10,
        expires_at: NOW + 50,
    }
}

pub fn verdict_with(body: &Value, header: &ResponseHeader, request_hash: [u8; 32]) -> Verdict {
    Verdict {
        envelope: sign_response(
            &server_key(),
            &request_hash,
            header,
            body.to_string().as_bytes(),
        ),
        request_hash: request_hash.to_vec(),
        min_block: 90,
    }
}

pub fn verdict(body: &Value) -> Verdict {
    verdict_with(body, &header(CHAIN), REQUEST_HASH)
}

/// Prepares the way the app does: it asks about the contract a transaction calls, so a clean
/// verdict about each address the tests call is supplied. `run_unasked` supplies none.
pub fn run(
    request: &SignRequest,
    verdicts: &[Verdict],
    context: &SignContext,
) -> Result<Prepared, SignError> {
    let mut all = verdicts.to_vec();
    all.extend([BOB, USDC].map(clean_target));
    run_unasked(request, &all, context)
}

pub fn run_unasked(
    request: &SignRequest,
    verdicts: &[Verdict],
    context: &SignContext,
) -> Result<Prepared, SignError> {
    prepare(&PrepareInputs {
        request,
        verdicts,
        context,
        from: ALICE,
        anchor: &anchor(),
        now: NOW,
    })
}

/// Prepares with one verdict that matches a plain send of `value` wei.
pub fn matching_native(value: u64) -> (SignRequest, Verdict) {
    let request = native_send(value);
    let body = body_for(&request, json!([native_delta(&format!("-{value}"))]));
    let verdict = verdict(&body);
    (request, verdict)
}

/// A counted answer that nothing is wrong with `address` as the recipient of a payment.
pub fn clean_recipient(address: Address) -> Verdict {
    verdict(&json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": address.to_checksum(None),
        "role": "recipient",
        "level": "green",
        "kind": "eoa",
        "reasons": [],
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    }))
}

/// A counted answer that nothing is wrong with `address` as the contract a transaction calls.
pub fn clean_target(address: Address) -> Verdict {
    verdict(&json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": address.to_checksum(None),
        "role": "target",
        "level": "green",
        "kind": "eoa",
        "reasons": [],
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    }))
}

/// A counted answer about `address` as the contract a transaction or signature calls.
pub fn target_with(address: Address, reasons: &[&str]) -> Verdict {
    verdict(&json!({
        "verdict": "risk",
        "chain_id": CHAIN.to_string(),
        "address": address.to_checksum(None),
        "role": "target",
        "level": if reasons.is_empty() { "green" } else { "caution" },
        "kind": "contract",
        "reasons": reasons,
        "facts": {},
        "checked_at": "2026-12-08T10:00:00Z"
    }))
}

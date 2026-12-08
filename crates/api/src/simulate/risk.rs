//! What the risk engine and the intent check make of a finished simulation, as the registry's
//! wire names.
//!
//! The server knows only what the chain tells it here: whether a spender is a contract.
//! Contract age, source verification and token lists are not read, so every contract spender
//! is "unknown", never "trusted", and the findings only ever add caution.

use alloy_primitives::{Address, U256};
use vigil_risk::facts::{AccountKind, ContractFacts, Facts};
use vigil_risk::intent::{self, Intent, IntentPolicy, IntentResult};
use vigil_risk::model::{
    Asset, Delta, Direction, Effects, Grant, GrantKind, RiskInput, Simulation,
};
use vigil_risk::reason::ReasonCode;
use vigil_risk::rules::assess;
use vigil_simulator::StateSource;

use super::{ApprovalJson, Body, Delta as DeltaJson};

/// `transfer(address,uint256)`.
const ERC20_TRANSFER: [u8; 4] = [0xa9, 0x05, 0x9c, 0xbb];
const ERC20_TRANSFER_LEN: usize = 4 + 32 + 32;
const INTENT_MISMATCH: &str = "intent_mismatch";

/// What the transaction itself says, which the simulation does not repeat.
pub(super) struct Call<'a> {
    pub chain_id: u64,
    /// Unix seconds of the simulated block.
    pub now: u64,
    pub to: Option<Address>,
    pub data: &'a [u8],
    pub intent: Option<&'a Intent>,
}

/// Wire names, most severe first, without duplicates. Empty unless the simulation succeeded:
/// a failed or reverted run already carries its own reason in the signing policy.
pub(super) fn reasons(state: &dyn StateSource, call: &Call<'_>, body: &Body) -> Vec<&'static str> {
    if body.status != "success" {
        return Vec::new();
    }
    let effects = Effects {
        deltas: body.deltas.iter().filter_map(|d| delta(call, d)).collect(),
        approvals: body.approvals.iter().filter_map(grant).collect(),
        swap_min_out: None,
    };
    let mut facts = Facts::default();
    for grant in &effects.approvals {
        facts.insert(grant.spender, spender_facts(state, grant.spender));
    }
    let verdict = assess(&RiskInput {
        chain_id: call.chain_id,
        now: call.now,
        actions: Vec::new(),
        simulation: Simulation::Succeeded(effects.clone()),
        origin: None,
        facts,
    });
    let mut found: Vec<&'static str> = Vec::new();
    for reason in verdict.reasons {
        // Token lists belong to the app, which knows its own; the server would call every
        // token unlisted, and the signing policy already judges transfers of unlisted tokens.
        // The simulation codes are the policy's to raise from the verdict's status.
        if matches!(
            reason.code,
            ReasonCode::UnknownTokenOutflow
                | ReasonCode::SimulationReverted
                | ReasonCode::SimulationFailed
                | ReasonCode::VerdictUnavailable
        ) {
            continue;
        }
        push_unique(&mut found, reason.code.as_str());
    }
    if let Some(stated) = call.intent
        && matches!(
            intent::check(stated, &effects, None, IntentPolicy::default()),
            IntentResult::Mismatch { .. }
        )
    {
        // Red, so it leads, as the engine's own ordering would put it.
        found.insert(0, INTENT_MISMATCH);
    }
    found
}

fn push_unique(found: &mut Vec<&'static str>, code: &'static str) {
    if !found.contains(&code) {
        found.push(code);
    }
}

fn spender_facts(state: &dyn StateSource, spender: Address) -> ContractFacts {
    let kind = match state.account(spender) {
        Ok(Some(account)) if !account.code.is_empty() => AccountKind::Contract,
        // An account that does not exist holds no code either.
        Ok(_) => AccountKind::Eoa,
        Err(_) => AccountKind::Unknown,
    };
    ContractFacts {
        kind,
        ..ContractFacts::unknown()
    }
}

/// A change of the sender's balance, as the body reported it. `None` for a value this code
/// did not write itself, which cannot happen but is not worth a panic.
fn delta(call: &Call<'_>, json: &DeltaJson) -> Option<Delta> {
    let (direction, digits) = match json.amount.strip_prefix('-') {
        Some(rest) => (Direction::Out, rest),
        None => (Direction::In, json.amount.as_str()),
    };
    let amount: U256 = digits.parse().ok()?;
    let (asset, counterparty) = match (json.standard, json.token.as_deref()) {
        ("native", _) => (Asset::Native, call.to),
        (_, Some(token)) => {
            let token: Address = token.parse().ok()?;
            (Asset::Token(token), transfer_recipient(call, token))
        }
        _ => return None,
    };
    Some(Delta {
        asset,
        direction,
        amount,
        counterparty: match direction {
            Direction::Out => counterparty,
            Direction::In => None,
        },
    })
}

/// Who an exact ERC-20 `transfer` pays, when this transaction is one for `token`.
fn transfer_recipient(call: &Call<'_>, token: Address) -> Option<Address> {
    if call.to != Some(token) || call.data.len() != ERC20_TRANSFER_LEN {
        return None;
    }
    let (selector, args) = call.data.split_at(4);
    if selector != ERC20_TRANSFER {
        return None;
    }
    let word = args.get(..32)?;
    // An address word has twelve zero bytes in front; anything else is not a plain transfer.
    let (padding, address) = word.split_at(12);
    padding
        .iter()
        .all(|byte| *byte == 0)
        .then(|| Address::from_slice(address))
}

/// Only allowances that exist after the transaction; a revoke gives nobody anything.
fn grant(json: &ApprovalJson) -> Option<Grant> {
    if !json.granted {
        return None;
    }
    let (amount, kind) = match json.standard {
        "erc20" => (json.amount.as_deref()?.parse().ok()?, GrantKind::Allowance),
        "erc721_all" | "erc1155_all" => (U256::MAX, GrantKind::OperatorForAll),
        // One token of an NFT collection.
        _ => (U256::ONE, GrantKind::Allowance),
    };
    Some(Grant {
        token: json.token.parse().ok()?,
        spender: json.spender.parse().ok()?,
        amount,
        kind,
    })
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use alloy_primitives::{B256, Bytes, address};
    use vigil_simulator::{AccountState, BlockContext, StateError};

    use super::*;

    const CHAIN: u64 = 11_155_111;
    const ALICE: Address = address!("00000000000000000000000000000000000A11cE");
    const BOB: Address = address!("0000000000000000000000000000000000000B0b");
    const TOKEN: Address = address!("1c7D4B196Cb0C7B01d743Fbc6116a902379C7238");
    const WALLET: Address = address!("00000000000000000000000000000000000000E0");
    const DAPP: Address = address!("00000000000000000000000000000000000000C0");

    struct Accounts(HashMap<Address, Result<Option<AccountState>, StateError>>);

    impl StateSource for Accounts {
        fn chain_id(&self) -> u64 {
            CHAIN
        }
        fn block(&self) -> BlockContext {
            BlockContext {
                number: 0,
                timestamp: 0,
                basefee: 0,
                coinbase: Address::ZERO,
                prevrandao: B256::ZERO,
                gas_limit: 0,
                excess_blob_gas: 0,
                blob_gasprice: 0,
            }
        }
        fn account(&self, address: Address) -> Result<Option<AccountState>, StateError> {
            self.0.get(&address).cloned().unwrap_or(Ok(None))
        }
        fn storage(&self, _: Address, _: U256) -> Result<U256, StateError> {
            Ok(U256::ZERO)
        }
        fn block_hash(&self, _: u64) -> Result<B256, StateError> {
            Ok(B256::ZERO)
        }
    }

    fn state() -> Accounts {
        let account = |code: &'static [u8]| {
            Ok(Some(AccountState {
                balance: U256::ZERO,
                nonce: 1,
                code: Bytes::from_static(code),
            }))
        };
        Accounts(HashMap::from([
            (WALLET, account(b"")),
            (DAPP, account(&[0x60, 0x00])),
            (BOB, Err(StateError::Unavailable)),
        ]))
    }

    fn native_out(amount: &str) -> DeltaJson {
        DeltaJson {
            standard: "native",
            token: None,
            token_id: None,
            amount: format!("-{amount}"),
        }
    }

    fn token_out(amount: &str) -> DeltaJson {
        DeltaJson {
            standard: "erc20",
            token: Some(TOKEN.to_checksum(None)),
            token_id: None,
            amount: format!("-{amount}"),
        }
    }

    fn allowance(spender: Address, amount: U256, granted: bool) -> ApprovalJson {
        ApprovalJson {
            standard: "erc20",
            token: TOKEN.to_checksum(None),
            spender: spender.to_checksum(None),
            token_id: None,
            amount: Some(amount.to_string()),
            granted,
        }
    }

    fn body(deltas: Vec<DeltaJson>, approvals: Vec<ApprovalJson>) -> Body {
        Body {
            verdict: "simulation",
            digest: String::new(),
            from: ALICE.to_checksum(None),
            status: "success",
            revert_data: None,
            gas_used: "0".to_owned(),
            base_fee_per_gas: "0".to_owned(),
            block_gas_limit: "0".to_owned(),
            deltas,
            approvals,
            risk_reasons: Vec::new(),
        }
    }

    fn call<'a>(to: Option<Address>, data: &'a [u8], intent: Option<&'a Intent>) -> Call<'a> {
        Call {
            chain_id: CHAIN,
            now: 1_796_688_000,
            to,
            data,
            intent,
        }
    }

    fn transfer_data(to: Address, amount: u64) -> Vec<u8> {
        let mut data = ERC20_TRANSFER.to_vec();
        data.extend_from_slice(&[0; 12]);
        data.extend_from_slice(to.as_slice());
        data.extend_from_slice(&U256::from(amount).to_be_bytes::<32>());
        data
    }

    #[test]
    fn a_plain_send_has_nothing_to_report() {
        let body = body(vec![native_out("5")], vec![]);
        assert!(reasons(&state(), &call(Some(BOB), &[], None), &body).is_empty());
    }

    #[test]
    fn a_token_transfer_does_not_claim_the_token_is_unlisted() {
        let data = transfer_data(BOB, 5);
        let body = body(vec![token_out("5")], vec![]);
        assert!(reasons(&state(), &call(Some(TOKEN), &data, None), &body).is_empty());
    }

    #[test]
    fn an_approval_to_a_wallet_address_is_red() {
        let body = body(vec![], vec![allowance(WALLET, U256::from(5), true)]);
        let found = reasons(&state(), &call(Some(TOKEN), &[], None), &body);
        assert_eq!(found, ["spender_is_eoa"]);
    }

    #[test]
    fn an_approval_to_a_contract_is_unknown_and_unlimited_adds_its_own_code() {
        let limited = body(vec![], vec![allowance(DAPP, U256::from(5), true)]);
        assert_eq!(
            reasons(&state(), &call(Some(TOKEN), &[], None), &limited),
            ["spender_unknown"]
        );
        let unlimited = body(vec![], vec![allowance(DAPP, U256::MAX, true)]);
        let found = reasons(&state(), &call(Some(TOKEN), &[], None), &unlimited);
        assert!(found.contains(&"unlimited_approval") && found.contains(&"spender_unknown"));
    }

    #[test]
    fn a_spender_whose_code_cannot_be_read_is_unknown_not_a_wallet() {
        let body = body(vec![], vec![allowance(BOB, U256::from(5), true)]);
        let found = reasons(&state(), &call(Some(TOKEN), &[], None), &body);
        assert_eq!(found, ["spender_unknown"]);
    }

    #[test]
    fn a_revoke_is_not_a_grant() {
        let body = body(vec![], vec![allowance(WALLET, U256::ZERO, false)]);
        assert!(reasons(&state(), &call(Some(TOKEN), &[], None), &body).is_empty());
    }

    #[test]
    fn an_operator_for_all_is_unlimited() {
        let all = ApprovalJson {
            standard: "erc721_all",
            token: TOKEN.to_checksum(None),
            spender: DAPP.to_checksum(None),
            token_id: None,
            amount: None,
            granted: true,
        };
        let found = reasons(
            &state(),
            &call(Some(TOKEN), &[], None),
            &body(vec![], vec![all]),
        );
        assert!(found.contains(&"unlimited_approval"));
    }

    #[test]
    fn a_failed_simulation_reports_nothing_of_its_own() {
        let mut failed = body(vec![], vec![allowance(WALLET, U256::from(5), true)]);
        failed.status = "reverted";
        assert!(reasons(&state(), &call(Some(TOKEN), &[], None), &failed).is_empty());
    }

    fn send_intent(to: Address, amount: u64) -> Intent {
        Intent::Send {
            asset: Asset::Native,
            amount: U256::from(amount),
            to,
        }
    }

    #[test]
    fn an_intent_that_matches_the_simulation_adds_nothing() {
        let intent = send_intent(BOB, 5);
        let body = body(vec![native_out("5")], vec![]);
        assert!(reasons(&state(), &call(Some(BOB), &[], Some(&intent)), &body).is_empty());
    }

    #[test]
    fn an_intent_the_simulation_contradicts_is_a_mismatch_and_leads() {
        let body = body(
            vec![native_out("5")],
            vec![allowance(DAPP, U256::MAX, true)],
        );
        for intent in [send_intent(WALLET, 5), send_intent(BOB, 6)] {
            let found = reasons(&state(), &call(Some(BOB), &[], Some(&intent)), &body);
            assert_eq!(found.first(), Some(&INTENT_MISMATCH));
        }
    }

    #[test]
    fn a_token_send_intent_is_checked_against_the_transfers_recipient() {
        let data = transfer_data(BOB, 5);
        let body = body(vec![token_out("5")], vec![]);
        let right = Intent::Send {
            asset: Asset::Token(TOKEN),
            amount: U256::from(5),
            to: BOB,
        };
        let wrong = Intent::Send {
            asset: Asset::Token(TOKEN),
            amount: U256::from(5),
            to: WALLET,
        };
        assert!(reasons(&state(), &call(Some(TOKEN), &data, Some(&right)), &body).is_empty());
        assert_eq!(
            reasons(&state(), &call(Some(TOKEN), &data, Some(&wrong)), &body),
            [INTENT_MISMATCH]
        );
    }

    #[test]
    fn transfer_calldata_that_is_not_a_clean_transfer_names_no_recipient() {
        let mut dirty = transfer_data(BOB, 5);
        dirty[4] = 1;
        let good = transfer_data(BOB, 5);
        let call_with = |data: &[u8]| transfer_recipient(&call(Some(TOKEN), data, None), TOKEN);
        assert_eq!(call_with(&good), Some(BOB));
        assert_eq!(call_with(&dirty), None);
        assert_eq!(call_with(&good[..67]), None);
        assert_eq!(
            transfer_recipient(&call(Some(BOB), &good, None), TOKEN),
            None
        );
    }
}

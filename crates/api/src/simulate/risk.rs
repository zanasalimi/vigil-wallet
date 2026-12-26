//! What the risk engine and the intent check make of a finished simulation, as the registry's
//! wire names.
//!
//! The facts about each party come from the address lookup: age, source verification, proxy
//! slot, shared lists. A party the lookup could not read is judged on what the simulated state
//! says, which is whether it holds code, and the check is reported incomplete, so it is never
//! "trusted".
//! The findings only ever add caution.

use std::cmp::Reverse;
use std::collections::BTreeMap;
use std::time::Duration;

use alloy_primitives::{Address, U256};
use tokio::task::JoinSet;
use vigil_risk::facts::{AccountKind, ContractFacts, EnvOpcode, Facts, Observed, contract_facts};
use vigil_risk::intent::{self, Intent, IntentPolicy, IntentResult};
use vigil_risk::model::{
    Action, Asset, Delta, Direction, Effects, Grant, GrantKind, RiskInput, Simulation,
};
use vigil_risk::reason::{Level, ReasonCode};
use vigil_risk::rules::assess;
use vigil_simulator::{EnvRead, StateSource};

use super::{ApprovalJson, Body, Delta as DeltaJson};
use crate::AppState;
use crate::lookup::Read;

/// `transfer(address,uint256)`.
const ERC20_TRANSFER: [u8; 4] = [0xa9, 0x05, 0x9c, 0xbb];
const ERC20_TRANSFER_LEN: usize = 4 + 32 + 32;
const INTENT_MISMATCH: &str = "intent_mismatch";
/// Addresses looked up per simulation. Beyond this the rest are judged on the simulated state
/// alone, which makes them incomplete.
const MAX_LOOKUPS: usize = 16;
/// What a lookup may run past its own budget, which it spends on giving up cleanly.
const GRACE: Duration = Duration::from_millis(150);

/// What the transaction itself says, which the simulation does not repeat.
pub(super) struct Call<'a> {
    pub chain_id: u64,
    /// Unix seconds of the simulated block.
    pub now: u64,
    pub to: Option<Address>,
    pub data: &'a [u8],
    pub intent: Option<&'a Intent>,
}

struct Local {
    kind: AccountKind,
    /// Environment opcodes this account executed on a path that moves value.
    env: Vec<EnvOpcode>,
}

/// The accounts a verdict is judged on: spenders of granted allowances, the account called,
/// and contracts that read the environment where value moved.
pub(super) struct Candidates {
    entries: BTreeMap<Address, Local>,
}

impl Candidates {
    pub(super) fn addresses(&self) -> Vec<Address> {
        self.entries.keys().copied().take(MAX_LOOKUPS).collect()
    }
}

fn kind_in(state: &dyn StateSource, address: Address) -> AccountKind {
    match state.account(address) {
        Ok(Some(account)) if !account.code.is_empty() => AccountKind::Contract,
        // An account that does not exist holds no code either.
        Ok(_) => AccountKind::Eoa,
        Err(_) => AccountKind::Unknown,
    }
}

fn opcode(read: vigil_simulator::EnvOpcode) -> EnvOpcode {
    use vigil_simulator::EnvOpcode as Sim;
    match read {
        Sim::Timestamp => EnvOpcode::Timestamp,
        Sim::Number => EnvOpcode::Number,
        Sim::Coinbase => EnvOpcode::Coinbase,
        Sim::Prevrandao => EnvOpcode::Prevrandao,
        Sim::GasLimit => EnvOpcode::GasLimit,
        Sim::Origin => EnvOpcode::Origin,
        Sim::GasLeft => EnvOpcode::GasLeft,
        Sim::BlockHash => EnvOpcode::BlockHash,
        // What the sender pays and what blobs cost both come from the fee market, so they read
        // to the user as the base fee.
        Sim::BaseFee | Sim::GasPrice | Sim::BlobBaseFee => EnvOpcode::BaseFee,
    }
}

pub(super) fn candidates(
    state: &dyn StateSource,
    to: Option<Address>,
    body: &Body,
    env_reads: &[EnvRead],
) -> Candidates {
    let mut entries: BTreeMap<Address, Local> = BTreeMap::new();
    if body.status != "success" {
        return Candidates { entries };
    }
    let mut add = |address: Address| {
        entries.entry(address).or_insert_with(|| Local {
            kind: kind_in(state, address),
            env: Vec::new(),
        });
    };
    for grant in body.approvals.iter().filter_map(grant) {
        add(grant.spender);
    }
    if let Some(to) = to {
        add(to);
    }
    for read in env_reads.iter().filter(|read| read.value_path) {
        add(read.contract);
    }
    for read in env_reads.iter().filter(|read| read.value_path) {
        if let Some(local) = entries.get_mut(&read.contract) {
            local.env.push(opcode(read.opcode));
        }
    }
    Candidates { entries }
}

/// Reads every candidate at once. A lookup that fails or is still running when the budget ends
/// is left out, and the verdict then treats that account as incomplete.
pub(super) async fn read_all(
    state: &AppState,
    chain_id: u64,
    head: u64,
    addresses: Vec<Address>,
    budget: Duration,
) -> BTreeMap<Address, Read> {
    let now = state.now();
    let mut tasks = JoinSet::new();
    for address in addresses {
        let chain = std::sync::Arc::clone(&state.services.chain);
        let lookup = state.services.lookup.clone();
        let store = state.store();
        tasks.spawn(async move {
            let read = lookup
                .read(chain.as_ref(), &store, chain_id, address, head, now, budget)
                .await;
            (address, read)
        });
    }
    let mut reads = BTreeMap::new();
    let _ = tokio::time::timeout(budget + GRACE, async {
        while let Some(done) = tasks.join_next().await {
            if let Ok((address, Ok(read))) = done {
                reads.insert(address, read);
            }
        }
    })
    .await;
    reads
}

/// `holds_allowance` accounts are judged as holders even when they delegate, see `as_holder`.
fn facts_for(local: &Local, read: Option<&Read>, holds_allowance: bool, now: u64) -> ContractFacts {
    let mut observed = read.map_or_else(
        || Observed {
            kind: local.kind,
            ..Observed::nothing()
        },
        |read| {
            if holds_allowance {
                read.as_holder().observed
            } else {
                read.observed.clone()
            }
        },
    );
    observed.env_on_value_path.clone_from(&local.env);
    contract_facts(observed, now)
}

/// Wire names, most severe first, without duplicates. Empty unless the simulation succeeded:
/// a failed or reverted run already carries its own reason in the signing policy.
///
/// `env_differs` says the same transaction did something else in a later block, which is
/// what a contract that reads the clock to hide from simulation looks like.
pub(super) fn reasons(
    call: &Call<'_>,
    body: &Body,
    candidates: &Candidates,
    reads: &BTreeMap<Address, Read>,
    env_differs: bool,
) -> Vec<&'static str> {
    if body.status != "success" {
        return Vec::new();
    }
    let effects = Effects {
        deltas: body.deltas.iter().filter_map(|d| delta(call, d)).collect(),
        approvals: body.approvals.iter().filter_map(grant).collect(),
        swap_min_out: None,
    };
    let mut facts = Facts::default();
    for (address, local) in &candidates.entries {
        let holds_allowance = effects.approvals.iter().any(|a| a.spender == *address);
        facts.insert(
            *address,
            facts_for(local, reads.get(address), holds_allowance, call.now),
        );
    }
    let mut actions = Vec::new();
    if let Some(target) = call.to.filter(|to| {
        candidates
            .entries
            .get(to)
            .is_some_and(|local| local.kind != AccountKind::Eoa)
    }) {
        actions.push(Action::Call { target });
    }
    let verdict = assess(&RiskInput {
        chain_id: call.chain_id,
        now: call.now,
        actions,
        simulation: Simulation::Succeeded(effects.clone()),
        origin: None,
        facts,
    });
    let mut found: Vec<(Level, ReasonCode)> = Vec::new();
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
        if !found.iter().any(|(_, code)| *code == reason.code) {
            found.push((reason.level, reason.code));
        }
    }
    if env_differs
        && !found
            .iter()
            .any(|(_, code)| *code == ReasonCode::EnvOpcodeOnValuePath)
    {
        found.push((
            ReasonCode::EnvOpcodeOnValuePath.level(),
            ReasonCode::EnvOpcodeOnValuePath,
        ));
    }
    // The rules call only an unread contract incomplete. The shared lists are read by the same
    // lookup, so a wallet address it did not answer for may be on one.
    if candidates
        .entries
        .keys()
        .any(|address| !reads.contains_key(address))
        && !found
            .iter()
            .any(|(_, code)| *code == ReasonCode::RiskIncomplete)
    {
        found.push((
            ReasonCode::RiskIncomplete.level(),
            ReasonCode::RiskIncomplete,
        ));
    }
    found.sort_by_key(|(level, code)| (Reverse(*level), *code));
    let mut names: Vec<&'static str> = found.into_iter().map(|(_, code)| code.as_str()).collect();
    if let Some(stated) = call.intent
        && matches!(
            intent::check(stated, &effects, None, IntentPolicy::default()),
            IntentResult::Mismatch { .. }
        )
    {
        // Red, so it leads, as the engine's own ordering would put it.
        names.insert(0, INTENT_MISMATCH);
    }
    names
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
        "erc20" | "permit2" => (json.amount.as_deref()?.parse().ok()?, GrantKind::Allowance),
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
    use vigil_risk::facts::Verification;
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

    fn found(state: &Accounts, call: &Call<'_>, body: &Body) -> Vec<&'static str> {
        let candidates = candidates(state, call.to, body, &[]);
        let reads = read_every(state, &candidates);
        reasons(call, body, &candidates, &reads, false)
    }

    /// A lookup that answered for every candidate and learned only whether it holds code.
    fn read_every(state: &Accounts, candidates: &Candidates) -> BTreeMap<Address, Read> {
        candidates
            .addresses()
            .into_iter()
            .map(|address| {
                let observed = Observed {
                    kind: kind_in(state, address),
                    ..Observed::nothing()
                };
                (address, read(observed))
            })
            .collect()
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
            implementations: Vec::new(),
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
        assert!(found(&state(), &call(Some(BOB), &[], None), &body).is_empty());
    }

    #[test]
    fn a_token_transfer_does_not_claim_the_token_is_unlisted() {
        let data = transfer_data(BOB, 5);
        let body = body(vec![token_out("5")], vec![]);
        assert!(found(&state(), &call(Some(TOKEN), &data, None), &body).is_empty());
    }

    #[test]
    fn an_approval_to_a_wallet_address_is_red() {
        let body = body(vec![], vec![allowance(WALLET, U256::from(5), true)]);
        let found = found(&state(), &call(Some(TOKEN), &[], None), &body);
        assert_eq!(found, ["spender_is_eoa"]);
    }

    #[test]
    fn an_approval_to_a_contract_is_unknown_and_unlimited_adds_its_own_code() {
        let limited = body(vec![], vec![allowance(DAPP, U256::from(5), true)]);
        assert_eq!(
            found(&state(), &call(Some(TOKEN), &[], None), &limited),
            ["spender_unknown", "risk_incomplete"]
        );
        let unlimited = body(vec![], vec![allowance(DAPP, U256::MAX, true)]);
        let found = found(&state(), &call(Some(TOKEN), &[], None), &unlimited);
        assert!(found.contains(&"unlimited_approval") && found.contains(&"spender_unknown"));
    }

    #[test]
    fn a_spender_whose_code_cannot_be_read_is_unknown_not_a_wallet() {
        let body = body(vec![], vec![allowance(BOB, U256::from(5), true)]);
        let found = found(&state(), &call(Some(TOKEN), &[], None), &body);
        assert_eq!(found, ["spender_unknown"]);
    }

    // The shared scam lists reach the verdict only through the lookup, so a wallet address
    // nobody looked up may be on one.
    #[test]
    fn an_account_the_lookup_did_not_answer_for_leaves_the_check_incomplete() {
        let sent = body(vec![native_out("5")], vec![]);
        let approved = body(vec![], vec![allowance(WALLET, U256::from(5), true)]);
        let cases = [
            (
                call(Some(WALLET), &[], None),
                &sent,
                vec!["risk_incomplete"],
            ),
            (call(Some(BOB), &[], None), &sent, vec!["risk_incomplete"]),
            (
                call(None, &[], None),
                &approved,
                vec!["spender_is_eoa", "risk_incomplete"],
            ),
        ];
        for (call, body, expected) in cases {
            let candidates = candidates(&state(), call.to, body, &[]);
            let found = reasons(&call, body, &candidates, &BTreeMap::new(), false);
            assert_eq!(found, expected);
        }
    }

    #[test]
    fn a_revoke_is_not_a_grant() {
        let body = body(vec![], vec![allowance(WALLET, U256::ZERO, false)]);
        assert!(found(&state(), &call(Some(TOKEN), &[], None), &body).is_empty());
    }

    #[test]
    fn a_permit2_grant_keeps_its_amount() {
        let json = ApprovalJson {
            standard: "permit2",
            ..allowance(BOB, U256::from(u128::MAX), true)
        };
        assert_eq!(grant(&json).map(|g| g.amount), Some(U256::from(u128::MAX)));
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
        let found = found(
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
        assert!(found(&state(), &call(Some(TOKEN), &[], None), &failed).is_empty());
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
        assert!(found(&state(), &call(Some(BOB), &[], Some(&intent)), &body).is_empty());
    }

    #[test]
    fn an_intent_the_simulation_contradicts_is_a_mismatch_and_leads() {
        let body = body(
            vec![native_out("5")],
            vec![allowance(DAPP, U256::MAX, true)],
        );
        for intent in [send_intent(WALLET, 5), send_intent(BOB, 6)] {
            let found = found(&state(), &call(Some(BOB), &[], Some(&intent)), &body);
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
        assert!(found(&state(), &call(Some(TOKEN), &data, Some(&right)), &body).is_empty());
        assert_eq!(
            found(&state(), &call(Some(TOKEN), &data, Some(&wrong)), &body),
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

    const DAY: u64 = 86_400;

    fn read(observed: Observed) -> Read {
        Read {
            observed,
            source: None,
            implementation: None,
            delegation: None,
            checked_at: 0,
        }
    }

    fn delegated(observed: Observed) -> Read {
        Read {
            delegation: Some(DAPP),
            ..read(Observed {
                upgradeable: true,
                ..observed
            })
        }
    }

    fn contract(first_seen_days_ago: u64, verification: Verification) -> Observed {
        Observed {
            kind: AccountKind::Contract,
            first_seen_at: Some(call(None, &[], None).now - first_seen_days_ago * DAY),
            verification,
            ..Observed::nothing()
        }
    }

    fn judged(
        reads: &[(Address, Observed)],
        body: &Body,
        call: &Call<'_>,
        differs: bool,
    ) -> Vec<&'static str> {
        let candidates = candidates(&state(), call.to, body, &[]);
        let mut answered = read_every(&state(), &candidates);
        answered.extend(
            reads
                .iter()
                .map(|(address, observed)| (*address, read(observed.clone()))),
        );
        reasons(call, body, &candidates, &answered, differs)
    }

    #[test]
    fn a_spender_the_lookup_read_is_judged_on_its_age_and_source() {
        let body = body(vec![], vec![allowance(DAPP, U256::from(5), true)]);
        let call = call(Some(TOKEN), &[], None);
        let cases = [
            (contract(400, Verification::Verified), vec![]),
            (contract(2, Verification::Verified), vec!["spender_young"]),
            (
                contract(400, Verification::Unverified),
                vec!["unverified_contract"],
            ),
            (
                contract(400, Verification::Unknown),
                vec!["spender_unknown", "risk_incomplete"],
            ),
        ];
        for (observed, expected) in cases {
            assert_eq!(judged(&[(DAPP, observed)], &body, &call, false), expected);
        }
    }

    #[test]
    fn a_delegated_account_is_a_wallet_as_spender_and_upgradeable_code_as_target() {
        let established = || contract(400, Verification::Verified);
        let approval = body(vec![], vec![allowance(DAPP, U256::from(5), true)]);
        let reads = BTreeMap::from([(DAPP, delegated(established()))]);
        let spender = call(Some(TOKEN), &[], None);
        let found = candidates(&state(), spender.to, &approval, &[]);
        let mut answered = read_every(&state(), &found);
        answered.extend(reads.clone());
        assert_eq!(
            reasons(&spender, &approval, &found, &answered, false),
            ["spender_is_eoa"]
        );

        let moved = body(vec![native_out("5")], vec![]);
        let target = call(Some(DAPP), &[], None);
        let found = candidates(&state(), target.to, &moved, &[]);
        assert_eq!(
            reasons(&target, &moved, &found, &reads, false),
            ["upgradeable_contract"]
        );
    }

    #[test]
    fn the_account_called_is_judged_even_when_nothing_is_approved() {
        let body = body(vec![native_out("5")], vec![]);
        let call = call(Some(DAPP), &[], None);
        let found = judged(
            &[(DAPP, contract(400, Verification::Unverified))],
            &body,
            &call,
            false,
        );
        assert_eq!(found, ["unverified_contract"]);
        let proxy = Observed {
            upgradeable: true,
            ..contract(400, Verification::Verified)
        };
        assert_eq!(
            judged(&[(DAPP, proxy)], &body, &call, false),
            ["upgradeable_contract"]
        );
    }

    #[test]
    fn a_clock_read_where_value_moved_matters_unless_the_contract_is_established() {
        let body = body(vec![native_out("5")], vec![]);
        let call = call(Some(DAPP), &[], None);
        let reads = [EnvRead {
            opcode: vigil_simulator::EnvOpcode::Timestamp,
            contract: DAPP,
            value_path: true,
        }];
        let judge = |observed: Observed| {
            let candidates = candidates(&state(), call.to, &body, &reads);
            let found: BTreeMap<Address, Read> = BTreeMap::from([(DAPP, read(observed))]);
            reasons(&call, &body, &candidates, &found, false)
        };
        assert_eq!(
            judge(contract(2, Verification::Verified)),
            ["env_opcode_on_value_path"]
        );
        assert!(judge(contract(400, Verification::Verified)).is_empty());
        // A read that moved no value is not on a value path.
        let quiet = [EnvRead {
            value_path: false,
            ..reads[0]
        }];
        assert!(
            candidates(&state(), call.to, &body, &quiet).entries[&DAPP]
                .env
                .is_empty()
        );
    }

    #[test]
    fn a_transaction_that_changes_with_the_block_is_flagged_and_ordered_by_severity() {
        let body = body(
            vec![native_out("5")],
            vec![allowance(WALLET, U256::from(5), true)],
        );
        let call = call(Some(DAPP), &[], None);
        let found = judged(&[], &body, &call, true);
        assert_eq!(found.first(), Some(&"spender_is_eoa"));
        assert!(found.contains(&"env_opcode_on_value_path"));
        let quiet = judged(&[], &self::body(vec![], vec![]), &call, true);
        assert!(quiet.contains(&"env_opcode_on_value_path"));
    }
}

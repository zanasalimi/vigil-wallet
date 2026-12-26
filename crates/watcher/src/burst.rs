//! Detects many real holders being drained through one caller.
//!
//! Detection has two stages. The first is cheap and sees every `Transfer` of the chain: it
//! notices a token whose recipient has pulled value from many distinct addresses inside the
//! window. The second reads that token's window from the chain and keeps only owners that look
//! like victims, because anyone can make a worthless token emit `Transfer` events from real
//! addresses (address poisoning) and a flag on such a token would teach users to ignore flags.
//!
//! The flag subject is the contract the drain went through, the top-level target of the
//! transactions, and not the token: the token only held the balances, and naming it would put a
//! hacked-token alert on every holder. The second stage reads the window from the token's own
//! logs, so a fake token that spoofs `Transfer` events can only ever name callers of its own
//! transactions.

use std::collections::{HashMap, HashSet, VecDeque};

use alloy_primitives::{Address, B256, U256, address};
use alloy_sol_types::{SolCall, SolEvent, sol};

use crate::error::{ConfigError, SourceError};
use crate::events::{GlobalEvent, Lookups, Transfer, decode_global};
use crate::facts::BurstFacts;
use crate::source::{ChainSource, LogQuery};
use crate::types::{ChainId, RawLog};

sol! {
    function balanceOf(address owner) external view returns (uint256);
    function decimals() external view returns (uint8);
}

/// Owners and transactions one verification looks up, as a multiple of the victims it needs.
/// A drain of ten thousand wallets is a flag at the first few hundred; the rest adds nothing
/// but RPC calls.
const LOOKUPS_PER_REQUIRED_VICTIM: usize = 8;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BurstConfig {
    /// Distinct victims needed to flag a token.
    pub min_distinct_holders: usize,
    /// Transfers further apart than this many blocks do not count together.
    pub window_blocks: u64,
    /// At most this many distinct recipients; a drain funnels into few addresses.
    pub max_recipients: usize,
    /// A victim must have held a whole token this many blocks before the window began, so
    /// addresses funded for the occasion do not count.
    pub min_holder_age_blocks: u64,
    /// Turns blocks into the seconds the feed reports.
    pub block_time_secs: u64,
    /// Upper bound on (token, recipient) pairs held in memory.
    pub max_tracked_pairs: usize,
}

impl BurstConfig {
    pub fn validate(&self) -> Result<(), ConfigError> {
        if self.min_distinct_holders < 2 {
            return Err(ConfigError::Invalid(
                "burst.min_distinct_holders must be at least 2",
            ));
        }
        if self.window_blocks == 0 {
            return Err(ConfigError::Invalid(
                "burst.window_secs must cover at least one block",
            ));
        }
        if self.max_recipients == 0 {
            return Err(ConfigError::Invalid(
                "burst.max_recipients must be at least 1",
            ));
        }
        if self.block_time_secs == 0 {
            return Err(ConfigError::Invalid(
                "chains.block_time_secs must be at least 1",
            ));
        }
        if self.max_tracked_pairs == 0 {
            return Err(ConfigError::Invalid(
                "burst.max_tracked_pairs must be at least 1",
            ));
        }
        Ok(())
    }

    /// Distinct sources one recipient needs before the token is looked at, when the drain is
    /// split as evenly as the recipient limit allows.
    fn candidate_threshold(&self) -> usize {
        self.min_distinct_holders
            .div_ceil(self.max_recipients)
            .max(2)
    }

    fn lookup_cap(&self) -> usize {
        self.min_distinct_holders
            .saturating_mul(LOOKUPS_PER_REQUIRED_VICTIM)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TransferObservation {
    pub token: Address,
    pub from: Address,
    pub to: Address,
    pub value: U256,
    pub block_number: u64,
    pub tx_hash: B256,
    pub log_index: u64,
}

/// A token worth reading: its window, ending at `block_number`, looks like a drain.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Candidate {
    pub token: Address,
    pub block_number: u64,
    /// Distinct senders of the token in the window when it was noticed.
    pub holders: usize,
}

#[derive(Debug, Default)]
struct Pair {
    seen: VecDeque<(u64, Address)>,
    holders: HashMap<Address, usize>,
    /// On a token's all-recipients window: distinct holders when it last became a candidate.
    last_candidate_holders: usize,
    /// Block of that candidate.
    last_candidate_block: u64,
    /// Newest block that touched the pair; the oldest are the first to make room.
    last_block: u64,
}

impl Pair {
    fn record(&mut self, block: u64, from: Address, window_start: u64, cap: usize) {
        self.last_block = self.last_block.max(block);
        self.evict_before(window_start);
        self.seen.push_back((block, from));
        *self.holders.entry(from).or_insert(0) += 1;
        // An entry per holder beyond the cap adds nothing: the threshold is already met.
        while self.seen.len() > cap {
            if let Some((_, oldest)) = self.seen.pop_front() {
                self.forget(oldest);
            }
        }
    }

    fn evict_before(&mut self, oldest_block: u64) {
        while let Some(&(block, holder)) = self.seen.front() {
            if block >= oldest_block {
                break;
            }
            self.seen.pop_front();
            self.forget(holder);
        }
    }

    fn forget(&mut self, holder: Address) {
        if let Some(count) = self.holders.get_mut(&holder) {
            *count = count.saturating_sub(1);
            if *count == 0 {
                self.holders.remove(&holder);
            }
        }
    }
}

/// Feed observations in block order. One detector per chain.
#[derive(Debug)]
pub struct BurstDetector {
    config: BurstConfig,
    pairs: HashMap<(Address, Address), Pair>,
    last_pruned_block: u64,
    /// Victims in the flag last published for a contract, so a drain that keeps growing is
    /// published again only when the count has doubled.
    published: HashMap<Address, u32>,
}

impl BurstDetector {
    pub fn new(config: BurstConfig) -> Result<Self, ConfigError> {
        config.validate()?;
        Ok(Self {
            config,
            pairs: HashMap::new(),
            last_pruned_block: 0,
            published: HashMap::new(),
        })
    }

    pub fn config(&self) -> &BurstConfig {
        &self.config
    }

    pub fn observe(&mut self, t: &TransferObservation) -> Option<Candidate> {
        if !counts_as_drain(t) {
            return None;
        }
        self.prune(t.block_number);

        let window_start = t.block_number.saturating_sub(self.config.window_blocks);
        let threshold = self.config.candidate_threshold();
        let cap = threshold.saturating_mul(8);
        // The all-recipients window of a token lives under the zero address, which a counted
        // transfer never targets. It decides when a growing drain is looked at again.
        let total_key = (t.token, Address::ZERO);
        let key = (t.token, t.to);
        let new_entries = usize::from(!self.pairs.contains_key(&key))
            + usize::from(!self.pairs.contains_key(&total_key));
        if self.pairs.len() + new_entries > self.config.max_tracked_pairs {
            self.make_room(new_entries, [key, total_key]);
        }
        let pair = self.pairs.entry(key).or_default();
        pair.record(t.block_number, t.from, window_start, cap);
        let pair_holders = pair.holders.len();

        let total_cap = self.config.min_distinct_holders.saturating_mul(8).max(cap);
        let total = self.pairs.entry(total_key).or_default();
        total.record(t.block_number, t.from, window_start, total_cap);
        let total_holders = total.holders.len();

        // A busy token's window never empties and its count is capped, so the next doubling
        // may be out of reach for good. One window after the last look it starts over.
        if t.block_number.saturating_sub(total.last_candidate_block) > self.config.window_blocks {
            total.last_candidate_holders = 0;
        }
        let armed = total.last_candidate_holders != 0;
        if !armed && pair_holders < threshold {
            return None;
        }
        // After the first look, the next ones come when the drain reaches the required size and
        // then each time it doubles, so a drain split over several recipients is read once all
        // of it is on chain and a growing one is not read on every transfer.
        let next = match total.last_candidate_holders {
            0 => 0,
            last if last < self.config.min_distinct_holders => self.config.min_distinct_holders,
            last => last.saturating_mul(2),
        };
        if total_holders < next || total_holders < threshold {
            if total_holders < threshold {
                total.last_candidate_holders = 0;
            }
            return None;
        }
        total.last_candidate_holders = total_holders;
        total.last_candidate_block = t.block_number;
        Some(Candidate {
            token: t.token,
            block_number: t.block_number,
            holders: total_holders,
        })
    }

    /// True when a drain of `victims` is news: the contract has no flag yet, or its flag named at
    /// most half as many.
    pub fn should_publish(&self, subject: Address, victims: u32) -> bool {
        self.published
            .get(&subject)
            .is_none_or(|last| victims >= last.saturating_mul(2))
    }

    pub fn record_published(&mut self, subject: Address, victims: u32) {
        if self.published.len() >= self.config.max_tracked_pairs {
            self.published.clear();
        }
        self.published.insert(subject, victims);
    }

    /// Frees room for `needed` new entries by dropping the pairs touched longest ago. Refusing
    /// new pairs instead would let a flood of fake recipients, or just a busy chain, leave the
    /// detector blind to a real drain that starts later. A tenth of the table goes at once so
    /// the scan does not repeat on every transfer.
    fn make_room(&mut self, needed: usize, keep: [(Address, Address); 2]) {
        let max = self.config.max_tracked_pairs;
        let target = max.saturating_sub(needed.max(max / 10));
        let mut others: Vec<((Address, Address), u64)> = self
            .pairs
            .iter()
            .filter(|(key, _)| !keep.contains(key))
            .map(|(key, pair)| (*key, pair.last_block))
            .collect();
        others.sort_unstable_by_key(|(_, last)| *last);
        let excess = self.pairs.len().saturating_sub(target);
        for (key, _) in others.into_iter().take(excess) {
            self.pairs.remove(&key);
        }
    }

    fn prune(&mut self, block_number: u64) {
        if block_number <= self.last_pruned_block {
            return;
        }
        self.last_pruned_block = block_number;
        let oldest = block_number.saturating_sub(self.config.window_blocks);
        self.pairs.retain(|_, pair| {
            pair.evict_before(oldest);
            !pair.seen.is_empty()
        });
    }
}

fn counts_as_drain(t: &TransferObservation) -> bool {
    !t.value.is_zero()
        && t.from != t.to
        && t.from != Address::ZERO
        && t.to != Address::ZERO
        && t.from != t.token
}

/// A drain the second stage confirmed, with the transfer that completed it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Verdict {
    /// The contract the drain went through: the one that pulled the funds, not the token.
    pub caller: Address,
    pub facts: BurstFacts,
    pub block_number: u64,
    pub tx_hash: B256,
    pub log_index: u64,
}

/// Contracts that every wallet approves and that anyone holding an allowance can call
/// directly. A drain through one of them names the contract as the caller, and the verdict
/// would tell every user who ever approved it that it was hacked, which an attacker with
/// twenty allowances can trigger on purpose. The party that really pulled the funds is not
/// the top-level target, so these groups are dropped rather than attributed to anyone.
const SHARED_INTERMEDIARIES: [Address; 1] = [address!("000000000022D473030F116dDEE9F6B43aC78BA3")];

/// Reads the token's window ending at `at_block` and decides whether it is a drain.
///
/// A victim is an owner that is not the transaction's sender, the caller of the token or any
/// recipient, and that held at least one whole token before the window began. A sender who
/// signs their own transaction is a user, not a victim, which is what keeps a busy exchange
/// router from looking like a drain. Reads the provider refuses for good (a pruned state, a
/// token without `decimals`) leave the owner uncounted: a missing flag is the safe direction
/// here, a false one is not.
///
/// The caller is the top-level target of the transaction. A drain that reaches the token
/// through further contracts is still attributed to the contract that was called first.
///
/// # Errors
///
/// A transient provider failure; the caller retries the range.
pub async fn verify<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    config: &BurstConfig,
    token: Address,
    at_block: u64,
    max_log_range: u64,
) -> Result<Option<Verdict>, SourceError> {
    let logs = match window_logs(source, chain_id, config, token, at_block, max_log_range).await {
        Ok(logs) => logs,
        Err(e) if !e.is_transient() => return Ok(None),
        Err(e) => return Err(e),
    };
    let lookups = Lookups::default();
    let transfers: Vec<TransferObservation> = logs
        .iter()
        .filter(|log| log.address == token)
        .filter_map(|log| match decode_global(chain_id, log, &lookups) {
            Some(GlobalEvent::Transfer(t)) if counts_as_drain(&t) => Some(t),
            _ => None,
        })
        .collect();

    // Sender and top-level target of each transaction, `None` where the chain does not say.
    let mut senders: HashMap<B256, Option<(Address, Address)>> = HashMap::new();
    let mut by_caller: HashMap<Address, Vec<(TransferObservation, Address)>> = HashMap::new();
    for t in &transfers {
        let info = match senders.get(&t.tx_hash) {
            Some(info) => *info,
            None if senders.len() >= config.lookup_cap() => continue,
            None => {
                let info = match source.transaction(chain_id, t.tx_hash).await {
                    Ok(found) => found.and_then(|tx| tx.to.map(|to| (tx.from, to))),
                    Err(e) if !e.is_transient() => None,
                    Err(e) => return Err(e),
                };
                senders.insert(t.tx_hash, info);
                info
            }
        };
        if let Some((sender, caller)) = info {
            by_caller.entry(caller).or_default().push((*t, sender));
        }
    }

    let Some(whole_unit) = token_unit(source, chain_id, token).await? else {
        return Ok(None);
    };

    let mut best: Option<Verdict> = None;
    for (caller, group) in &by_caller {
        if SHARED_INTERMEDIARIES.contains(caller) {
            continue;
        }
        let verdict = judge_group(source, chain_id, config, *caller, group, whole_unit).await?;
        if let Some(v) = verdict
            && best.is_none_or(|b| v.facts.victims > b.facts.victims)
        {
            best = Some(v);
        }
    }
    Ok(best)
}

/// The token's `Transfer` logs over the window ending at `at_block`. The window is usually wider
/// than providers let one `eth_getLogs` span, so it is read in pieces, smaller ones if refused.
async fn window_logs<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    config: &BurstConfig,
    token: Address,
    at_block: u64,
    max_log_range: u64,
) -> Result<Vec<RawLog>, SourceError> {
    let mut chunk = max_log_range.max(1);
    let mut start = at_block.saturating_sub(config.window_blocks);
    let mut logs = Vec::new();
    while start <= at_block {
        let query = LogQuery {
            from_block: start,
            to_block: at_block.min(start.saturating_add(chunk - 1)),
            addresses: vec![token],
            topic0: vec![Transfer::SIGNATURE_HASH],
        };
        match source.logs(chain_id, &query).await {
            Ok(mut part) => {
                logs.append(&mut part);
                start = query.to_block.saturating_add(1);
            }
            Err(SourceError::RangeTooLarge) if chunk > 1 => chunk = (chunk / 2).max(1),
            Err(e) => return Err(e),
        }
    }
    Ok(logs)
}

/// `10^decimals`, or `None` for a token that does not say.
async fn token_unit<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    token: Address,
) -> Result<Option<U256>, SourceError> {
    let data = decimalsCall {}.abi_encode().into();
    match source.call(chain_id, token, data).await {
        Ok(ret) => Ok(decimalsCall::abi_decode_returns(&ret)
            .ok()
            .filter(|d| *d <= 77)
            .map(|d| U256::from(10).pow(U256::from(d)))),
        Err(e) if !e.is_transient() => Ok(None),
        Err(e) => Err(e),
    }
}

async fn judge_group<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    config: &BurstConfig,
    caller: Address,
    group: &[(TransferObservation, Address)],
    whole_unit: U256,
) -> Result<Option<Verdict>, SourceError> {
    let recipients: HashSet<Address> = group.iter().map(|(t, _)| t.to).collect();
    let first_block = group.iter().map(|(t, _)| t.block_number).min().unwrap_or(0);
    let held_at = first_block.saturating_sub(config.min_holder_age_blocks);

    let mut held_before: HashMap<Address, bool> = HashMap::new();
    let mut victims: Vec<&TransferObservation> = Vec::new();
    for (t, sender) in group {
        let owner = t.from;
        if owner == caller || owner == *sender || recipients.contains(&owner) {
            continue;
        }
        let held = match held_before.get(&owner) {
            Some(held) => *held,
            None if held_before.len() >= config.lookup_cap() => continue,
            None => {
                let held = held_a_whole_unit(source, chain_id, t.token, owner, held_at, whole_unit)
                    .await?;
                held_before.insert(owner, held);
                held
            }
        };
        if held {
            victims.push(t);
        }
    }

    let owners: HashSet<Address> = victims.iter().map(|t| t.from).collect();
    let paid: HashSet<Address> = victims.iter().map(|t| t.to).collect();
    if owners.len() < config.min_distinct_holders || paid.len() > config.max_recipients {
        return Ok(None);
    }
    let (Some(first), Some(last)) = (
        victims.iter().map(|t| t.block_number).min(),
        victims.iter().max_by_key(|t| (t.block_number, t.log_index)),
    ) else {
        return Ok(None);
    };
    let span = last.block_number.saturating_sub(first);
    Ok(Some(Verdict {
        caller,
        facts: BurstFacts {
            victims: u32::try_from(owners.len()).unwrap_or(u32::MAX),
            window_seconds: span
                .saturating_mul(config.block_time_secs)
                .max(config.block_time_secs),
            recipients: u32::try_from(paid.len()).unwrap_or(u32::MAX),
        },
        block_number: last.block_number,
        tx_hash: last.tx_hash,
        log_index: last.log_index,
    }))
}

async fn held_a_whole_unit<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    token: Address,
    owner: Address,
    block: u64,
    whole_unit: U256,
) -> Result<bool, SourceError> {
    let data = balanceOfCall { owner }.abi_encode().into();
    match source.call_at(chain_id, token, data, block).await {
        Ok(ret) => Ok(balanceOfCall::abi_decode_returns(&ret).is_ok_and(|b| b >= whole_unit)),
        Err(e) if !e.is_transient() => Ok(false),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use alloy_primitives::Bytes;
    use alloy_sol_types::SolValue;
    use proptest::prelude::*;

    use super::*;
    use crate::fixture::{FixtureCall, FixtureChain, FixtureSource};
    use crate::source::TxInfo;
    use crate::types::RawLog;

    fn config(n: usize, window: u64) -> BurstConfig {
        BurstConfig {
            min_distinct_holders: n,
            window_blocks: window,
            max_recipients: 1,
            min_holder_age_blocks: 100,
            block_time_secs: 12,
            max_tracked_pairs: 1000,
        }
    }

    fn transfer(from: u8, to: u8, value: u64, block: u64) -> TransferObservation {
        TransferObservation {
            token: Address::repeat_byte(0xAA),
            from: Address::repeat_byte(from),
            to: Address::repeat_byte(to),
            value: U256::from(value),
            block_number: block,
            tx_hash: B256::repeat_byte(1),
            log_index: 0,
        }
    }

    #[test]
    fn a_pair_becomes_a_candidate_at_the_threshold() {
        let mut d = BurstDetector::new(config(3, 10)).unwrap();
        assert!(d.observe(&transfer(1, 99, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 99, 5, 101)).is_none());
        let hit = d.observe(&transfer(3, 99, 5, 102)).unwrap();
        assert_eq!(hit.token, Address::repeat_byte(0xAA));
        assert_eq!(hit.block_number, 102);
    }

    #[test]
    fn splitting_across_recipients_lowers_the_per_recipient_threshold() {
        let split = BurstConfig {
            max_recipients: 3,
            ..config(20, 10)
        };
        let mut d = BurstDetector::new(split).unwrap();
        // Twenty victims over three recipients means at least seven for one of them.
        let mut candidate = None;
        for from in 1..=7u8 {
            candidate = d.observe(&transfer(from, 99, 5, 100));
        }
        assert!(candidate.is_some());
    }

    #[test]
    fn a_growing_drain_is_a_candidate_again_when_it_doubles() {
        let mut d = BurstDetector::new(config(2, 100)).unwrap();
        assert!(d.observe(&transfer(1, 99, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 99, 5, 100)).is_some());
        assert!(d.observe(&transfer(3, 99, 5, 101)).is_none());
        assert!(d.observe(&transfer(4, 99, 5, 101)).is_some());
        assert!(d.observe(&transfer(5, 99, 5, 102)).is_none());
    }

    #[test]
    fn a_token_that_stays_busy_is_still_looked_at_after_a_window() {
        let mut d = BurstDetector::new(config(2, 10)).unwrap();
        // One new sender a block, so the token's window never empties and its count runs
        // past anything it could double to.
        let looked_at: Vec<u64> = (0..100u8)
            .filter_map(|i| d.observe(&transfer(1 + i, 200, 5, 100 + u64::from(i))))
            .map(|c| c.block_number)
            .collect();
        assert!(looked_at.iter().any(|block| *block > 180), "{looked_at:?}");
    }

    #[test]
    fn a_drain_split_over_recipients_is_read_again_once_all_of_it_is_on_chain() {
        let mut d = BurstDetector::new(BurstConfig {
            max_recipients: 3,
            ..config(5, 100)
        })
        .unwrap();
        assert!(d.observe(&transfer(1, 90, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 90, 5, 100)).is_some());
        assert!(d.observe(&transfer(3, 91, 5, 101)).is_none());
        assert!(d.observe(&transfer(4, 91, 5, 101)).is_none());
        let last = d.observe(&transfer(5, 92, 5, 102)).unwrap();
        assert_eq!(last.block_number, 102);
    }

    #[test]
    fn publishing_again_needs_twice_the_victims() {
        let mut d = BurstDetector::new(config(2, 10)).unwrap();
        let token = Address::repeat_byte(0xAA);
        assert!(d.should_publish(token, 20));
        d.record_published(token, 20);
        assert!(!d.should_publish(token, 39));
        assert!(d.should_publish(token, 40));
        assert!(d.should_publish(Address::repeat_byte(0xBB), 2));
    }

    #[test]
    fn poisoning_style_zero_value_transfers_never_count() {
        let mut d = BurstDetector::new(config(3, 10)).unwrap();
        for holder in 1..=50u8 {
            assert!(d.observe(&transfer(holder, 99, 0, 100)).is_none());
        }
    }

    #[test]
    fn one_holder_repeated_is_not_a_burst() {
        let mut d = BurstDetector::new(config(3, 10)).unwrap();
        for block in 100..140 {
            assert!(d.observe(&transfer(1, 99, 5, block)).is_none());
        }
    }

    #[test]
    fn mints_burns_and_self_transfers_do_not_count() {
        let mut d = BurstDetector::new(config(2, 10)).unwrap();
        let mint = TransferObservation {
            from: Address::ZERO,
            ..transfer(1, 99, 5, 100)
        };
        let burn = TransferObservation {
            to: Address::ZERO,
            ..transfer(2, 99, 5, 100)
        };
        let own = transfer(3, 3, 5, 100);
        assert!(d.observe(&mint).is_none());
        assert!(d.observe(&burn).is_none());
        assert!(d.observe(&own).is_none());
        assert!(d.observe(&transfer(4, 99, 5, 100)).is_none());
    }

    #[test]
    fn holders_outside_the_window_do_not_add_up() {
        let mut d = BurstDetector::new(config(3, 10)).unwrap();
        assert!(d.observe(&transfer(1, 99, 5, 100)).is_none());
        assert!(d.observe(&transfer(2, 99, 5, 105)).is_none());
        assert!(d.observe(&transfer(3, 99, 111, 111)).is_none());
    }

    #[test]
    fn a_full_table_makes_room_for_a_drain_that_starts_later() {
        let mut d = BurstDetector::new(BurstConfig {
            max_tracked_pairs: 4,
            ..config(2, 100)
        })
        .unwrap();
        // A flood of fake recipients fills the table.
        for to in 10..20 {
            assert!(d.observe(&transfer(1, to, 5, 100)).is_none());
        }
        assert!(d.observe(&transfer(50, 99, 5, 150)).is_none());
        assert!(d.observe(&transfer(51, 99, 5, 150)).is_some());
        assert!(d.pairs.len() <= 4);
    }

    #[test]
    fn rejects_thresholds_that_cannot_work() {
        assert!(BurstDetector::new(config(1, 10)).is_err());
        assert!(BurstDetector::new(config(2, 0)).is_err());
        let bad_recipients = BurstConfig {
            max_recipients: 0,
            ..config(2, 10)
        };
        assert!(BurstDetector::new(bad_recipients).is_err());
        let bad_block_time = BurstConfig {
            block_time_secs: 0,
            ..config(2, 10)
        };
        assert!(BurstDetector::new(bad_block_time).is_err());
    }

    proptest! {
        #[test]
        fn below_threshold_never_becomes_a_candidate(
            n in 2u8..8,
            real in prop::collection::vec(1u8..20, 0..60),
            spam in prop::collection::vec((20u8..200, 0u64..10), 0..200),
        ) {
            let mut d = BurstDetector::new(config(usize::from(n), 1000)).unwrap();
            // Restrict real holders to n - 1 distinct addresses.
            let allowed: Vec<u8> = (1..n).collect();
            for (i, h) in real.iter().enumerate() {
                let from = allowed[usize::from(*h) % allowed.len()];
                prop_assert!(d.observe(&transfer(from, 99, 1 + i as u64, 100 + i as u64 % 50)).is_none());
            }
            for (h, block) in spam {
                prop_assert!(d.observe(&transfer(h, 99, 0, 100 + block)).is_none());
            }
        }

        #[test]
        fn spread_wider_than_window_never_becomes_a_candidate(n in 2u8..8, gap in 11u64..50) {
            let mut d = BurstDetector::new(config(usize::from(n), 10)).unwrap();
            for h in 0..(n * 3) {
                let block = 100 + u64::from(h) * gap;
                prop_assert!(d.observe(&transfer(h + 1, 99, 3, block)).is_none());
            }
        }
    }

    const TOKEN: Address = address!("00000000000000000000000000000000000000aa");
    const DRAINER: Address = address!("00000000000000000000000000000000000000dd");
    const ATTACKER: Address = address!("00000000000000000000000000000000000000ee");
    const WHOLE: u64 = 1_000_000;
    /// The block the first victim is drained at; balances are read 100 blocks before it.
    const FIRST_BLOCK: u64 = 1_001;
    const HELD_AT: u64 = FIRST_BLOCK - 100;

    fn log(from: Address, to: Address, tx: u8, block: u64) -> RawLog {
        RawLog {
            address: TOKEN,
            topics: vec![Transfer::SIGNATURE_HASH, from.into_word(), to.into_word()],
            data: Bytes::from(U256::from(5).abi_encode()),
            block_number: block,
            tx_hash: B256::repeat_byte(tx),
            log_index: u64::from(tx),
        }
    }

    fn balance(owner: Address, held: u64) -> FixtureCall {
        FixtureCall {
            to: TOKEN,
            data: balanceOfCall { owner }.abi_encode().into(),
            returns: Bytes::from(U256::from(held).abi_encode()),
            block: Some(HELD_AT),
        }
    }

    fn chain(with_decimals: bool) -> FixtureSource {
        chain_with_range(with_decimals, 10_000)
    }

    fn chain_with_range(with_decimals: bool, max_log_range: u64) -> FixtureSource {
        let calls = with_decimals
            .then(|| FixtureCall {
                to: TOKEN,
                data: decimalsCall {}.abi_encode().into(),
                returns: Bytes::from(U256::from(6).abi_encode()),
                block: None,
            })
            .into_iter()
            .collect();
        FixtureSource::new(vec![FixtureChain {
            chain_id: 1,
            head: 2_000,
            max_log_range,
            calls,
            ..FixtureChain::default()
        }])
    }

    /// Owner `i` is drained to `recipient` by a transaction that `sender` signed and that
    /// called `DRAINER`.
    fn drain(source: &FixtureSource, i: u8, recipient: Address, sender: Address, held: u64) {
        let owner = Address::repeat_byte(i);
        source.push_log(1, log(owner, recipient, i, 1_000 + u64::from(i)));
        source.set_transaction(
            1,
            B256::repeat_byte(i),
            TxInfo {
                from: sender,
                to: Some(DRAINER),
            },
        );
        source.push_call(1, balance(owner, held));
    }

    fn staged(victims: u8) -> FixtureSource {
        let source = chain(true);
        for i in 1..=victims {
            drain(&source, i, ATTACKER, ATTACKER, 2 * WHOLE);
        }
        source
    }

    async fn judge(source: &FixtureSource, n: usize) -> Option<Verdict> {
        let cfg = BurstConfig {
            max_recipients: 3,
            ..config(n, 600)
        };
        verify(source, 1, &cfg, TOKEN, 1_100, 10_000).await.unwrap()
    }

    #[tokio::test]
    async fn a_window_wider_than_the_provider_allows_is_read_in_pieces() {
        let source = chain_with_range(true, 50);
        for i in 1..=20 {
            drain(&source, i, ATTACKER, ATTACKER, 2 * WHOLE);
        }
        let verdict = judge(&source, 20).await.unwrap();
        assert_eq!(verdict.facts.victims, 20);
    }

    #[tokio::test]
    async fn twenty_real_holders_drained_through_one_caller_are_a_burst() {
        let verdict = judge(&staged(20), 20).await.unwrap();
        assert_eq!(verdict.facts.victims, 20);
        assert_eq!(verdict.facts.recipients, 1);
        assert_eq!(verdict.facts.window_seconds, 19 * 12);
        assert_eq!(verdict.block_number, 1_020);
    }

    #[tokio::test]
    async fn a_drain_called_straight_on_permit2_names_no_contract() {
        let source = chain(true);
        for i in 1..=20u8 {
            let owner = Address::repeat_byte(i);
            source.push_log(1, log(owner, ATTACKER, i, 1_000 + u64::from(i)));
            source.set_transaction(
                1,
                B256::repeat_byte(i),
                TxInfo {
                    from: ATTACKER,
                    to: Some(SHARED_INTERMEDIARIES[0]),
                },
            );
            source.push_call(1, balance(owner, 2 * WHOLE));
        }
        assert!(judge(&source, 20).await.is_none());
    }

    #[tokio::test]
    async fn nineteen_are_not() {
        assert!(judge(&staged(19), 20).await.is_none());
    }

    #[tokio::test]
    async fn owners_funded_for_the_occasion_do_not_count() {
        let source = chain(true);
        // Twenty owners, none of whom held a token a day earlier.
        for i in 1..=20u8 {
            drain(&source, i, ATTACKER, ATTACKER, 0);
        }
        assert!(judge(&source, 20).await.is_none());
    }

    #[tokio::test]
    async fn a_balance_below_one_whole_unit_does_not_count() {
        let source = chain(true);
        for i in 1..=20u8 {
            drain(&source, i, ATTACKER, ATTACKER, WHOLE - 1);
        }
        assert!(judge(&source, 20).await.is_none());
        let exact = chain(true);
        for i in 1..=20u8 {
            drain(&exact, i, ATTACKER, ATTACKER, WHOLE);
        }
        assert!(judge(&exact, 20).await.is_some());
    }

    #[tokio::test]
    async fn owners_who_signed_their_own_transaction_are_users_not_victims() {
        let source = chain(true);
        // As with a swap through a router: the owner sends the transaction.
        for i in 1..=20u8 {
            drain(&source, i, ATTACKER, Address::repeat_byte(i), 2 * WHOLE);
        }
        assert!(judge(&source, 20).await.is_none());
    }

    #[tokio::test]
    async fn the_caller_and_the_recipients_are_not_victims() {
        let source = staged(20);
        // The caller and a recipient also appear as sources. They add no victim, however
        // often they appear.
        for tx in 100..105u8 {
            source.push_log(1, log(DRAINER, ATTACKER, tx, 1_050));
            source.push_log(1, log(ATTACKER, DRAINER, tx + 10, 1_050));
            for hash in [tx, tx + 10] {
                source.set_transaction(
                    1,
                    B256::repeat_byte(hash),
                    TxInfo {
                        from: ATTACKER,
                        to: Some(DRAINER),
                    },
                );
            }
        }
        assert_eq!(judge(&source, 20).await.unwrap().facts.victims, 20);
        assert!(judge(&source, 21).await.is_none());
    }

    #[tokio::test]
    async fn up_to_three_recipients_are_one_drain_and_four_are_not() {
        let three = chain(true);
        for i in 1..=20u8 {
            drain(
                &three,
                i,
                Address::repeat_byte(0xC0 + i % 3),
                ATTACKER,
                2 * WHOLE,
            );
        }
        assert_eq!(judge(&three, 20).await.unwrap().facts.recipients, 3);

        let four = chain(true);
        for i in 1..=20u8 {
            drain(
                &four,
                i,
                Address::repeat_byte(0xC0 + i % 4),
                ATTACKER,
                2 * WHOLE,
            );
        }
        assert!(judge(&four, 20).await.is_none());
    }

    #[tokio::test]
    async fn separate_callers_are_not_added_together() {
        let source = chain(true);
        for i in 1..=20u8 {
            drain(&source, i, ATTACKER, ATTACKER, 2 * WHOLE);
            let caller = Address::repeat_byte(0xD0 + i % 2);
            source.set_transaction(
                1,
                B256::repeat_byte(i),
                TxInfo {
                    from: ATTACKER,
                    to: Some(caller),
                },
            );
        }
        assert!(judge(&source, 20).await.is_none());
        assert!(judge(&source, 10).await.is_some());
    }

    #[tokio::test]
    async fn a_token_that_does_not_report_decimals_is_never_flagged() {
        let source = chain(false);
        for i in 1..=20u8 {
            drain(&source, i, ATTACKER, ATTACKER, 2 * WHOLE);
        }
        assert!(judge(&source, 20).await.is_none());
    }

    #[tokio::test]
    async fn an_unknown_transaction_is_skipped_not_guessed_at() {
        let source = chain(true);
        for i in 1..=20u8 {
            let owner = Address::repeat_byte(i);
            source.push_log(1, log(owner, ATTACKER, i, 1_000 + u64::from(i)));
            source.push_call(1, balance(owner, 2 * WHOLE));
        }
        assert!(judge(&source, 20).await.is_none());
    }
}

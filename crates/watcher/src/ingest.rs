//! Per-chain scanning loop: read confirmed blocks in chunks, decode, append flags, advance
//! the cursor.
//!
//! Crash safety comes from ordering: flags are appended before the cursor moves, and the
//! store deduplicates, so a restart re-reads at most one tick of blocks and adds nothing twice.

use std::collections::{HashMap, HashSet, VecDeque};
use std::time::Instant;

use alloy_primitives::{Address, B256, U256};
use alloy_sol_types::SolEvent;
use tracing::{info, warn};

use crate::burst::{BurstDetector, Candidate, TransferObservation, verify};
use crate::config::{ChainConfig, WatcherConfig};
use crate::error::{ConfigError, SourceError, WatcherError};
use crate::events::{
    ExecutionFromModuleSuccess, GlobalEvent, IMPLEMENTATION_SLOT, Lookups, TransactionAdded,
    Upgraded, VaultEntry, VaultIndex, VaultRole, decode_expiration, decode_global, decode_vault,
    expiration_call_data, global_topics, tx_nonce_call_data, vault_topics,
};
use crate::facts::{FlagFacts, NoExpiryFacts};
use crate::hacked::HackedList;
use crate::source::{ChainSource, LogQuery};
use crate::store::FlagStore;
use crate::types::{ChainId, Cursor, NewFlag, RawLog, VaultWatch};
use crate::wake::{WakeCoalescer, WakeSink};
use crate::wake_cap::VaultWakeCap;

/// Providers reject address filters that are too long; stay well under typical limits.
const MAX_ADDRESSES_PER_QUERY: usize = 50;
/// Reads of earlier proxy implementations per chunk. A contract can emit `Upgraded` at will,
/// and each one would otherwise cost a request.
const MAX_IMPLEMENTATION_READS: usize = 64;
/// Tokens whose window is read per tick. Anyone can make a token look like a candidate, so the
/// budget keeps a flood of them from using up the provider.
const MAX_VERIFICATIONS_PER_TICK: usize = 16;
/// Candidates kept for later ticks; the oldest is dropped beyond this.
const MAX_PENDING_CANDIDATES: usize = 1_024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct TickReport {
    pub from_block: u64,
    pub to_block: u64,
    pub new_flags: usize,
}

struct ChainState {
    config: ChainConfig,
    detector: BurstDetector,
    /// Tokens that look like a drain and have not been read yet.
    pending: VecDeque<Candidate>,
    /// Current `getLogs` span; only ever shrinks, so one rejection is enough to learn the limit.
    chunk: u64,
    /// The burst window is in memory, so the first scan after a start reads back over it.
    warmed: bool,
    expiry_checked: HashSet<Address>,
}

pub struct Watcher<S, T, W> {
    source: S,
    store: T,
    wake: W,
    chains: HashMap<ChainId, ChainState>,
    hacked_list: Option<std::path::PathBuf>,
    coalescer: WakeCoalescer,
    vault_wakes: VaultWakeCap,
    poll_interval: std::time::Duration,
}

impl<S: ChainSource, T: FlagStore, W: WakeSink> Watcher<S, T, W> {
    pub fn new(config: &WatcherConfig, source: S, store: T, wake: W) -> Result<Self, ConfigError> {
        config.validate()?;
        let mut chains = HashMap::new();
        for chain in &config.chains {
            chains.insert(
                chain.chain_id,
                ChainState {
                    config: chain.clone(),
                    detector: BurstDetector::new(config.burst.for_chain(chain.block_time_secs))?,
                    pending: VecDeque::new(),
                    chunk: chain.max_log_range,
                    warmed: false,
                    expiry_checked: HashSet::new(),
                },
            );
        }
        Ok(Self {
            source,
            store,
            wake,
            chains,
            hacked_list: config.hacked_list_path.clone(),
            coalescer: WakeCoalescer::new(config.wake_interval()),
            vault_wakes: VaultWakeCap::default(),
            poll_interval: config.poll_interval(),
        })
    }

    pub fn source(&self) -> &S {
        &self.source
    }

    pub fn store(&self) -> &T {
        &self.store
    }

    pub fn chain_ids(&self) -> Vec<ChainId> {
        let mut ids: Vec<ChainId> = self.chains.keys().copied().collect();
        ids.sort_unstable();
        ids
    }

    /// Reads and processes the next confirmed blocks of one chain.
    pub async fn tick(&mut self, chain_id: ChainId, now: u64) -> Result<TickReport, WatcherError> {
        let state = self
            .chains
            .get_mut(&chain_id)
            .ok_or(WatcherError::UnknownChain(chain_id))?;
        let confirmations = state.config.confirmations;

        let head = self.source.chain_head(chain_id).await?;
        let safe_head = head.saturating_sub(confirmations);

        let resume = match self.store.cursor(chain_id).await? {
            Some(cursor) => {
                let canonical = self
                    .source
                    .block_hash(chain_id, cursor.block_number)
                    .await?;
                if canonical == Some(cursor.block_hash) {
                    cursor.block_number.saturating_add(1)
                } else {
                    warn!(
                        chain_id,
                        block = cursor.block_number,
                        "stored cursor is no longer canonical, rescanning"
                    );
                    let rewind = confirmations.saturating_mul(2).max(1);
                    cursor.block_number.saturating_sub(rewind).saturating_add(1)
                }
            }
            // Starting past the head would return before a cursor is ever saved, and the
            // next tick would start past the new head again, so the head block is read.
            None => state.config.start_block.unwrap_or(safe_head),
        };
        if resume > safe_head {
            return Ok(TickReport {
                from_block: resume,
                to_block: safe_head,
                new_flags: 0,
            });
        }
        let to = safe_head.min(resume.saturating_add(state.config.max_blocks_per_tick - 1));
        let scan_from = if state.warmed {
            resume
        } else {
            resume.saturating_sub(state.detector.config().window_blocks)
        };

        let vaults = self.store.active_vaults(chain_id, now).await?;
        let mut index = VaultIndex::new();
        for v in &vaults {
            let entry = |role| VaultEntry {
                role,
                safe: v.safe,
                delay_module: v.delay_module,
            };
            index.insert(v.safe, entry(VaultRole::Safe));
            index.insert(v.delay_module, entry(VaultRole::DelayModule));
        }
        let mut watched: Vec<Address> = index.keys().copied().collect();
        watched.sort_unstable();

        let mut flags = Vec::new();
        let mut start = scan_from;
        while start <= to {
            let end = to.min(start.saturating_add(state.chunk - 1));
            match scan_chunk(&self.source, chain_id, start, end, &watched).await {
                Ok(logs) => {
                    let lookups = prefetch(&self.source, chain_id, &index, &logs).await?;
                    let candidates = process_logs(
                        chain_id,
                        &index,
                        &mut state.detector,
                        &logs,
                        &lookups,
                        &mut flags,
                    );
                    for candidate in candidates {
                        // One entry per token: the newest window is the one worth reading, and a
                        // token repeated many times must not push other tokens out of the queue.
                        state
                            .pending
                            .retain(|queued| queued.token != candidate.token);
                        state.pending.push_back(candidate);
                    }
                    while state.pending.len() > MAX_PENDING_CANDIDATES {
                        state.pending.pop_front();
                    }
                    start = end.saturating_add(1);
                }
                Err(SourceError::RangeTooLarge) if state.chunk > 1 => {
                    state.chunk = (state.chunk / 2).max(1);
                }
                Err(e) => return Err(e.into()),
            }
        }
        state.warmed = true;

        flags.extend(
            verify_pending(
                &self.source,
                chain_id,
                &mut state.detector,
                &mut state.pending,
                state.chunk,
            )
            .await?,
        );
        flags.extend(
            check_expiry(
                &self.source,
                chain_id,
                &vaults,
                &mut state.expiry_checked,
                to,
            )
            .await,
        );

        let inserted = self.store.append_flags(flags, now).await?;
        let block_hash = self
            .source
            .block_hash(chain_id, to)
            .await?
            .ok_or(WatcherError::Source(SourceError::Malformed))?;
        self.store
            .save_cursor(
                chain_id,
                Cursor {
                    block_number: to,
                    block_hash,
                },
            )
            .await?;

        // Every flag is asked, so each vault flag counts against its caps even when another
        // flag of the same tick already makes the wake due.
        let mut wake = false;
        for flag in &inserted {
            let f = &flag.flag;
            wake |= self.vault_wakes.admit(f.chain_id, f.address, f.kind, now);
        }
        if wake {
            self.coalescer.flags_published();
        }
        info!(
            chain_id,
            from = resume,
            to,
            new_flags = inserted.len(),
            "scanned blocks"
        );
        Ok(TickReport {
            from_block: resume,
            to_block: to,
            new_flags: inserted.len(),
        })
    }

    /// Appends a flag for every entry of the hacked-contracts list. A list that fails
    /// validation adds nothing: the previous flags stay, which is the safe direction.
    pub async fn sync_hacked_list(&mut self, now: u64) -> Result<usize, WatcherError> {
        let Some(path) = self.hacked_list.clone() else {
            return Ok(0);
        };
        let list = match HackedList::load(&path) {
            Ok(list) => list,
            Err(e) => {
                warn!(error = %e, "hacked-contracts list rejected");
                return Ok(0);
            }
        };
        let mut blocks = HashMap::new();
        for entry in list.entries() {
            if let std::collections::hash_map::Entry::Vacant(slot) = blocks.entry(entry.chain_id) {
                let block = self
                    .store
                    .cursor(entry.chain_id)
                    .await?
                    .map_or(0, |c| c.block_number);
                slot.insert(block);
            }
        }
        let inserted = self
            .store
            .append_flags(
                list.flags(|chain| blocks.get(&chain).copied().unwrap_or(0)),
                now,
            )
            .await?;
        if !inserted.is_empty() {
            self.coalescer.flags_published();
        }
        Ok(inserted.len())
    }

    /// Queues the wake for flags whose own wake was refused and whose window has since freed.
    pub fn release_deferred_wakes(&mut self, now: u64) {
        if self.vault_wakes.release_deferred(now) {
            self.coalescer.flags_published();
        }
    }

    /// Sends the wake if one is due.
    pub async fn deliver_wake(&mut self, now: Instant) {
        if !self.coalescer.take_due(now) {
            return;
        }
        if self.wake.wake().await.is_err() {
            warn!("wake delivery failed, will retry");
            self.coalescer.restore();
        } else {
            self.coalescer.delivered();
        }
    }

    pub fn next_wake_deadline(&self) -> Option<Instant> {
        self.coalescer.next_deadline()
    }

    /// Runs until `shutdown` resolves.
    pub async fn run(mut self, shutdown: impl std::future::Future<Output = ()> + Send) {
        tokio::pin!(shutdown);
        loop {
            let now = unix_now();
            if let Err(e) = self.sync_hacked_list(now).await {
                warn!(error = %e, "hacked-contracts sync failed");
            }
            for chain_id in self.chain_ids() {
                if let Err(e) = self.tick(chain_id, now).await {
                    warn!(chain_id, error = %e, "tick failed");
                }
            }
            self.release_deferred_wakes(now);
            self.deliver_wake(Instant::now()).await;

            let mut sleep_for = self.poll_interval;
            if let Some(deadline) = self.next_wake_deadline() {
                sleep_for = sleep_for.min(deadline.saturating_duration_since(Instant::now()));
            }
            tokio::select! {
                () = &mut shutdown => return,
                () = tokio::time::sleep(sleep_for) => {}
            }
        }
    }
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

async fn scan_chunk<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    from_block: u64,
    to_block: u64,
    watched: &[Address],
) -> Result<Vec<(bool, RawLog)>, SourceError> {
    let mut out = Vec::new();
    let global = LogQuery {
        from_block,
        to_block,
        addresses: Vec::new(),
        topic0: global_topics(),
    };
    for log in source.logs(chain_id, &global).await? {
        out.push((false, log));
    }
    for batch in watched.chunks(MAX_ADDRESSES_PER_QUERY) {
        let query = LogQuery {
            from_block,
            to_block,
            addresses: batch.to_vec(),
            topic0: vault_topics(),
        };
        for log in source.logs(chain_id, &query).await? {
            out.push((true, log));
        }
    }
    // A provider that answers outside the asked range is wrong or hostile; ignore the extras.
    out.retain(|(_, log)| (from_block..=to_block).contains(&log.block_number));
    Ok(out)
}

/// Reads what the decoders need and cannot get from a log: the time of a block that queued a
/// Delay item, and the implementation a proxy had before it was upgraded.
///
/// A queued item is the reason a vault owner gets woken, so a provider outage stops the scan
/// and the range is tried again. The earlier implementation is context: without it the flag is
/// still published, with `null`.
async fn prefetch<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    index: &VaultIndex,
    logs: &[(bool, RawLog)],
) -> Result<Lookups, SourceError> {
    let mut lookups = Lookups::default();
    let mut implementation_reads = 0;
    for (is_vault, log) in logs {
        let Some(topic0) = log.topics.first() else {
            continue;
        };
        if *is_vault && *topic0 == TransactionAdded::SIGNATURE_HASH {
            if lookups.block_times.contains_key(&log.block_number) {
                continue;
            }
            match source.block_timestamp(chain_id, log.block_number).await {
                Ok(Some(time)) => {
                    lookups.block_times.insert(log.block_number, time);
                }
                Ok(None) => {}
                Err(e) if e.is_transient() => return Err(e),
                Err(_) => {}
            }
        } else if *is_vault && *topic0 == ExecutionFromModuleSuccess::SIGNATURE_HASH {
            let Some(delay) = cancelling_module_delay(index, log) else {
                continue;
            };
            let key = (delay, log.block_number);
            if lookups.raised_tx_nonces.contains_key(&key) {
                continue;
            }
            if let Some(nonce) = raised_tx_nonce(source, chain_id, delay, log.block_number).await? {
                lookups.raised_tx_nonces.insert(key, nonce);
            }
        } else if !*is_vault
            && *topic0 == Upgraded::SIGNATURE_HASH
            && implementation_reads < MAX_IMPLEMENTATION_READS
        {
            implementation_reads += 1;
            let before = log.block_number.saturating_sub(1);
            if let Ok(word) = source
                .storage_at(chain_id, log.address, IMPLEMENTATION_SLOT, before)
                .await
                && let Some(previous) = implementation_from_word(word)
            {
                lookups
                    .previous_implementations
                    .insert((log.address, log.block_number), previous);
            }
        }
    }
    Ok(lookups)
}

/// The Delay of the watched Safe that logged a module call, unless the module is that Delay:
/// the Delay running an item also moves `txNonce`, and that is an execution, not a cancel.
fn cancelling_module_delay(index: &VaultIndex, log: &RawLog) -> Option<Address> {
    let entry = index.get(&log.address)?;
    let module = log.topics.get(1)?;
    let (padding, module) = module.as_slice().split_at(12);
    let module = Address::from_slice(module);
    (entry.role == VaultRole::Safe
        && padding.iter().all(|b| *b == 0)
        && module != entry.delay_module)
        .then_some(entry.delay_module)
}

/// The Delay's `txNonce` after `block`, when it is higher than before it. A transient failure
/// stops the scan so the range is read again; a cancel is what the vault owner is told about.
async fn raised_tx_nonce<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    delay: Address,
    block: u64,
) -> Result<Option<U256>, SourceError> {
    let read = |at: u64| source.call_at(chain_id, delay, tx_nonce_call_data(), at);
    let (before, after) = match (read(block.saturating_sub(1)).await, read(block).await) {
        (Ok(before), Ok(after)) => (before, after),
        (Err(e), _) | (_, Err(e)) if e.is_transient() => return Err(e),
        _ => return Ok(None),
    };
    let word = |ret: &[u8]| (ret.len() == 32).then(|| U256::from_be_slice(ret));
    Ok(match (word(&before), word(&after)) {
        (Some(before), Some(after)) if after > before => Some(after),
        _ => None,
    })
}

fn implementation_from_word(word: B256) -> Option<Address> {
    let (padding, address) = word.as_slice().split_at(12);
    let address = Address::from_slice(address);
    (padding.iter().all(|b| *b == 0) && address != Address::ZERO).then_some(address)
}

fn process_logs(
    chain_id: ChainId,
    index: &VaultIndex,
    detector: &mut BurstDetector,
    logs: &[(bool, RawLog)],
    lookups: &Lookups,
    flags: &mut Vec<NewFlag>,
) -> Vec<Candidate> {
    let mut transfers: Vec<TransferObservation> = Vec::new();
    for (is_vault, log) in logs {
        if *is_vault {
            flags.extend(decode_vault(chain_id, index, log, lookups));
            continue;
        }
        match decode_global(chain_id, log, lookups) {
            Some(GlobalEvent::Flag(flag)) => flags.push(flag),
            Some(GlobalEvent::Transfer(t)) => transfers.push(t),
            None => {}
        }
    }
    transfers.sort_by_key(|t| (t.block_number, t.log_index));
    transfers
        .iter()
        .filter_map(|t| detector.observe(t))
        .collect()
}

/// Reads the window of up to `MAX_VERIFICATIONS_PER_TICK` candidate tokens and publishes the
/// ones that are real drains. A candidate that cannot be read because the provider is down
/// stays queued for the next tick.
async fn verify_pending<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    detector: &mut BurstDetector,
    pending: &mut VecDeque<Candidate>,
    max_log_range: u64,
) -> Result<Vec<NewFlag>, SourceError> {
    let mut flags = Vec::new();
    for _ in 0..MAX_VERIFICATIONS_PER_TICK {
        let Some(candidate) = pending.pop_front() else {
            break;
        };
        let config = *detector.config();
        let verdict = match verify(
            source,
            chain_id,
            &config,
            candidate.token,
            candidate.block_number,
            max_log_range,
        )
        .await
        {
            Ok(verdict) => verdict,
            Err(e) => {
                pending.push_front(candidate);
                return Err(e);
            }
        };
        let Some(verdict) = verdict else {
            continue;
        };
        if !detector.should_publish(verdict.caller, verdict.facts.victims) {
            continue;
        }
        detector.record_published(verdict.caller, verdict.facts.victims);
        flags.push(NewFlag::new(
            chain_id,
            verdict.caller,
            verdict.block_number,
            Some(verdict.tx_hash),
            Some(verdict.log_index),
            FlagFacts::TransferBurst(verdict.facts),
        ));
    }
    Ok(flags)
}

/// A Delay module deployed with `txExpiration = 0` emits nothing we will ever scan, so read it.
async fn check_expiry<S: ChainSource>(
    source: &S,
    chain_id: ChainId,
    vaults: &[VaultWatch],
    checked: &mut HashSet<Address>,
    block_number: u64,
) -> Vec<NewFlag> {
    let mut flags = Vec::new();
    for vault in vaults {
        if checked.contains(&vault.delay_module) {
            continue;
        }
        match source
            .call(chain_id, vault.delay_module, expiration_call_data())
            .await
        {
            Ok(ret) => {
                checked.insert(vault.delay_module);
                if decode_expiration(&ret).is_some_and(|v| v.is_zero()) {
                    flags.push(NewFlag::new(
                        chain_id,
                        vault.safe,
                        block_number,
                        None,
                        None,
                        FlagFacts::VaultNoExpiry(NoExpiryFacts {
                            delay_module: vault.delay_module,
                        }),
                    ));
                }
            }
            Err(e) if e.is_transient() => warn!(chain_id, "expiry check deferred"),
            Err(_) => {
                // Not a Delay module, or one that refuses the call; nothing to learn.
                checked.insert(vault.delay_module);
            }
        }
    }
    flags
}

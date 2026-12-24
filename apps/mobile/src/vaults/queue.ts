import type { Hex } from 'viem';

import type { VaultQueueQuery, VaultQueueResult } from './serverQueue';
import type { ReaderPair } from '../rpc/access';
import type { ChainReader, QueueLog } from '../rpc/reader';
import { logChunks, maxLogChunks, readDelayState, readItemMeta, type ItemMeta } from './chainRead';
import type { VaultCore } from './core';
import { readClosures, type Closure } from './executions';
import { itemStatus, itemTimes, nextExecutable, type ItemStatus } from './status';
import type { DelayState, ItemFields, VaultRecord } from './types';

/** The most items the queue view loads, counted from the head of the queue. */
export const maxQueueItems = 500;
const metaBatch = 8;

export interface QueueItem {
  nonce: bigint;
  fields: ItemFields;
  /** The hash the Delay stores, which the fields were proven to produce. */
  txHash: Hex;
  queuedAt: bigint;
  unlocksAt: bigint;
  expiresAt: bigint | null;
  status: ItemStatus;
  /** Only the head can run, and only once it is ready. */
  executable: boolean;
  /** Not sent from this phone. The sheet shows it in red with "Not queued from this phone". */
  foreign: boolean;
}

/**
 * An item the Delay has passed: it ran, it was cancelled (skipped by the guardian's reset of
 * the counter), or the chain data did not settle which. `unknown` is never shown as executed.
 */
export interface ClosedItem {
  nonce: bigint;
  fields: ItemFields;
  txHash: Hex;
  queuedAt: bigint;
  status: Closure;
  foreign: boolean;
}

export type QueueLoad =
  | {
      kind: 'ok';
      state: DelayState;
      items: readonly QueueItem[];
      source: 'server' | 'chain';
      /** The server answered, but its list did not match the chain, so it was not used. */
      serverIgnored: boolean;
      /** More than `maxQueueItems` were waiting; the rest are not loaded. */
      truncated: boolean;
      /** The most recent items that already ran or were cancelled, newest first, within the same 500. */
      closed: readonly ClosedItem[];
      /** False when some recent item could not be proven against the chain and so is not listed. */
      historyComplete: boolean;
    }
  /** The Delay was read, but the items could not all be proven against it. */
  | { kind: 'items-failed'; state: DelayState }
  | { kind: 'unavailable' };

export interface QueueDeps {
  pair: ReaderPair;
  core: Pick<VaultCore, 'itemHash'>;
  vaultQueue: (query: VaultQueueQuery) => Promise<VaultQueueResult>;
  /** Sources for reads that only prove past items, so they do not hold up `pair`; `pair` when absent. */
  historyPair?: ReaderPair;
  /** Pause between reads of a Delay the two nodes disagree on; defaults to a real timer. */
  sleep?: (ms: number) => Promise<void>;
  /** Past items whose outcome is known, kept between reads; see queueMemoryFor. */
  memory?: QueueMemory;
  /**
   * The block a vault began in, for a record that does not know it. Asked only when a log scan is
   * needed, so a vault with nothing to prove never pays for the search.
   */
  creationBlock?: (record: VaultRecord) => Promise<bigint | null>;
}

/**
 * Past items by Delay and nonce, since a closed item with a known outcome never changes, and the
 * reads still under way, so screens that ask for the same vault at once share one read.
 */
export interface QueueMemory {
  closed: Map<string, ClosedItem>;
  reading: Map<string, SharedRead>;
}

interface SharedRead {
  done: Promise<QueueLoad>;
  /** The waiting items, once handed over, for a screen that joins later. */
  waiting: QueueLoad | null;
  listeners: ((load: QueueLoad) => void)[];
}

export const emptyQueueMemory = (): QueueMemory => ({ closed: new Map(), reading: new Map() });

const memories = new WeakMap<object, QueueMemory>();

/**
 * The memory for one unlocked wallet, so every screen that reads a vault asks the server and the
 * nodes only for the history it has not seen yet. A long history read again on every poll would
 * use up the server's per-address budget, which a guardian on the same network shares.
 */
export function queueMemoryFor(owner: object): QueueMemory {
  const known = memories.get(owner);
  if (known !== undefined) return known;
  const created = emptyQueueMemory();
  memories.set(owner, created);
  return created;
}

const memoryKey = (record: VaultRecord, nonce: bigint): string =>
  `${record.config.delay.toLowerCase()}:${nonce.toString()}`;

interface Candidate {
  fields: ItemFields;
  txHash: Hex;
}

const sameHash = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** A candidate is proven when the core's hash of its fields is what the Delay stored. */
function proven(
  core: QueueDeps['core'],
  candidate: Candidate | undefined,
  meta: ItemMeta,
): boolean {
  if (candidate === undefined) return false;
  const computed = core.itemHash(candidate.fields);
  return (
    computed !== null && sameHash(computed, meta.txHash) && sameHash(candidate.txHash, meta.txHash)
  );
}

async function readMetas(
  pair: ReaderPair,
  record: VaultRecord,
  from: bigint,
  to: bigint,
): Promise<ItemMeta[] | null> {
  const nonces: bigint[] = [];
  for (let nonce = from; nonce < to; nonce += 1n) nonces.push(nonce);
  const metas: ItemMeta[] = [];
  for (let at = 0; at < nonces.length; at += metaBatch) {
    const batch = await Promise.all(
      nonces
        .slice(at, at + metaBatch)
        .map((nonce) => readItemMeta(pair, record.config.delay, nonce)),
    );
    for (const meta of batch) {
      if (meta === null) return null;
      metas.push(meta);
    }
  }
  return metas;
}

async function fromServer(
  deps: QueueDeps,
  record: VaultRecord,
  state: DelayState,
  from: bigint,
  headBlock: bigint,
): Promise<{ answered: boolean; candidates: Map<bigint, Candidate> }> {
  const candidates = new Map<bigint, Candidate>();
  let next = from;
  for (;;) {
    const result = await deps.vaultQueue({
      chainId: record.config.chainId,
      safe: record.config.safe,
      delay: record.config.delay,
      fromNonce: next,
      headBlock,
    });
    if (!result.ok) return { answered: false, candidates: new Map() };
    const { page } = result;
    // The server's counters were read at its own block. A list that does not describe this
    // chain state is not used; the app reads the logs instead.
    if (page.queueNonce !== state.queueNonce || page.txNonce !== state.txNonce) {
      return { answered: true, candidates: new Map() };
    }
    for (const item of page.items) {
      if (item.data !== null) {
        candidates.set(item.nonce, {
          txHash: item.txHash,
          fields: { to: item.to, value: item.value, data: item.data, operation: item.operation },
        });
      }
    }
    if (!page.hasMore || page.toNonce <= next) return { answered: true, candidates };
    next = page.toNonce;
  }
}

async function fromLogs(
  pair: ReaderPair,
  record: VaultRecord,
  headBlock: bigint,
): Promise<Map<bigint, Candidate> | null> {
  const found = new Map<bigint, Candidate>();
  try {
    const chunks = logChunks(record.createdBlock, headBlock);
    // A range this long is not scanned in part: the newest items would be the ones left out.
    if (chunks.length > maxLogChunks) return null;
    const readAll = (reader: ChainReader): Promise<QueueLog[][]> =>
      Promise.all(chunks.map(([from, to]) => reader.queueLogs(record.config.delay, from, to)));
    // Some free nodes cap log ranges below the chunk size; the other node of the pair may not.
    const read = await readAll(pair[0]).catch(() => readAll(pair[1]));
    for (const log of read.flat()) {
      if (log.operation !== 0 && log.operation !== 1) continue;
      found.set(log.nonce, {
        txHash: log.txHash,
        fields: { to: log.to, value: log.value, data: log.data, operation: log.operation },
      });
    }
  } catch {
    return null;
  }
  return found;
}

/**
 * The items below the Delay's `txNonce`, each proven against the hash the Delay stored. One that
 * cannot be proven is left out and `historyComplete` says so, rather than shown on the server's word.
 */
async function readHistory(
  deps: QueueDeps,
  record: VaultRecord,
  state: DelayState,
  lowest: bigint,
  headBlock: bigint,
  candidates: Map<bigint, Candidate>,
  here: Set<string>,
): Promise<{ closed: ClosedItem[]; historyComplete: boolean }> {
  if (lowest === state.txNonce) return { closed: [], historyComplete: true };
  const metas = await readMetas(deps.pair, record, lowest, state.txNonce);
  const proofs = (metas ?? []).flatMap((meta, index) => {
    const nonce = lowest + BigInt(index);
    const candidate = candidates.get(nonce);
    return candidate !== undefined && proven(deps.core, candidate, meta)
      ? [{ nonce, candidate, queuedAt: meta.queuedAt }]
      : [];
  });
  const historyComplete = metas !== null && proofs.length === metas.length;
  if (proofs.length === 0) return { closed: [], historyComplete };
  const closures = await readClosures(
    deps,
    record,
    headBlock,
    state.txNonce,
    proofs.map(({ nonce, candidate }) => ({ nonce, txHash: candidate.txHash })),
  );
  const closed = proofs
    .map(({ nonce, candidate, queuedAt }) => ({
      nonce,
      fields: candidate.fields,
      txHash: candidate.txHash,
      queuedAt,
      status: closures.get(nonce) ?? 'unknown',
      foreign: !here.has(candidate.txHash.toLowerCase()),
    }))
    .reverse();
  for (const item of closed) {
    if (item.status !== 'unknown') deps.memory?.closed.set(memoryKey(record, item.nonce), item);
  }
  return { closed, historyComplete };
}

/**
 * What to show after a read. A read that failed leaves the last full list in place when it
 * proves nothing moved, since a stop, cancel or release reads the chain again before anything
 * is signed. Counters that moved are shown, so a new withdrawal is never hidden behind old items.
 */
export function keepReadable(shown: QueueLoad | null, next: QueueLoad): QueueLoad {
  if (shown?.kind !== 'ok' || next.kind === 'ok') return next;
  if (next.kind === 'unavailable') return shown;
  const same =
    next.state.txNonce === shown.state.txNonce && next.state.queueNonce === shown.state.queueNonce;
  return same ? shown : next;
}

/**
 * The queue of a vault, as the chain proves it. The server list is only a shortcut: every
 * item is accepted only when the core's hash of its fields equals the hash the Delay stores
 * for that slot. A list that fails this is dropped and the logs are read through the app's
 * own endpoints. Statuses and countdowns use the chain's clock.
 */
export function loadQueue(
  deps: QueueDeps,
  record: VaultRecord,
  onWaiting?: (load: QueueLoad) => void,
): Promise<QueueLoad> {
  const memory = deps.memory;
  if (memory === undefined) return readQueue(deps, record, onWaiting);
  const key = record.config.delay.toLowerCase();
  const running = memory.reading.get(key);
  if (running !== undefined) {
    if (running.waiting !== null)
      return joinLate(deps, record, running, running.waiting, onWaiting);
    if (onWaiting !== undefined) running.listeners.push(onWaiting);
    return running.done;
  }
  const listeners = onWaiting === undefined ? [] : [onWaiting];
  const shared: SharedRead = {
    done: Promise.resolve({ kind: 'unavailable' }),
    waiting: null,
    listeners,
  };
  shared.done = readQueue(deps, record, (load) => {
    shared.waiting = load;
    for (const listener of shared.listeners) listener(load);
  }).finally(() => {
    if (memory.reading.get(key) === shared) memory.reading.delete(key);
  });
  memory.reading.set(key, shared);
  return shared.done;
}

/**
 * Joins a read whose waiting items were handed over earlier. Proving the past can take minutes
 * more, so the counters are read again: a list they no longer match is not passed on, and a
 * fresh read takes the place of the old one.
 */
async function joinLate(
  deps: QueueDeps,
  record: VaultRecord,
  running: SharedRead,
  handed: QueueLoad,
  onWaiting?: (load: QueueLoad) => void,
): Promise<QueueLoad> {
  const state = await readDelayState(deps.pair, record.config.delay, deps.sleep);
  if (state === null) return { kind: 'unavailable' };
  const moved =
    handed.kind === 'ok' &&
    (handed.state.txNonce !== state.txNonce || handed.state.queueNonce !== state.queueNonce);
  if (!moved) {
    onWaiting?.(handed);
    return running.done;
  }
  // Another screen may have started the fresh read while the counters were being read.
  const key = record.config.delay.toLowerCase();
  if (deps.memory?.reading.get(key) === running) deps.memory.reading.delete(key);
  return loadQueue(deps, record, onWaiting);
}

/**
 * `onWaiting` gets the waiting items as soon as they are proven, before the past ones, whose
 * proof can take a minute on public nodes the first time.
 */
async function readQueue(
  deps: QueueDeps,
  record: VaultRecord,
  onWaiting?: (load: QueueLoad) => void,
): Promise<QueueLoad> {
  const state = await readDelayState(deps.pair, record.config.delay, deps.sleep);
  if (state === null) return { kind: 'unavailable' };
  const waiting = state.queueNonce - state.txNonce;
  const to =
    waiting > BigInt(maxQueueItems) ? state.txNonce + BigInt(maxQueueItems) : state.queueNonce;
  const truncated = to < state.queueNonce;
  // The recent past shares the 500: whatever the waiting items leave over, newest first.
  const room = BigInt(maxQueueItems) - (to - state.txNonce);
  const oldest = state.txNonce - (state.txNonce < room ? state.txNonce : room);
  // The oldest items whose outcome was seen before are not asked for again, newest first.
  const remembered: ClosedItem[] = [];
  let lowest = oldest;
  for (;;) {
    const known =
      lowest < state.txNonce ? deps.memory?.closed.get(memoryKey(record, lowest)) : undefined;
    if (known === undefined) break;
    remembered.unshift(known);
    lowest += 1n;
  }
  // With nothing waiting the counters alone answer for the list, so it is handed over before
  // the server and the logs, which only concern past items.
  if (waiting === 0n) {
    onWaiting?.({
      kind: 'ok',
      state,
      items: [],
      source: 'chain',
      serverIgnored: false,
      truncated: false,
      closed: remembered,
      historyComplete: lowest === state.txNonce,
    });
  }
  const past: QueueDeps = { ...deps, pair: deps.historyPair ?? deps.pair };
  const headBlock = await deps.pair[0].head().then(
    (head) => head.number,
    () => null,
  );
  if (waiting === 0n && lowest === state.txNonce) {
    // An empty queue asks the server too, so a vault with nothing waiting sends what one with
    // withdrawals does, and a pad vault is read exactly like a real one. The answer is not needed.
    if (headBlock !== null) await fromServer(deps, record, state, state.txNonce, headBlock);
    return {
      kind: 'ok',
      state,
      items: [],
      source: 'chain',
      serverIgnored: false,
      truncated: false,
      closed: remembered,
      historyComplete: true,
    };
  }

  // Without a known start a scan would begin at block 0 and run to its limit, so the start is
  // looked up once, and only for the reads that scan.
  let started: Promise<VaultRecord> | null = null;
  const withStart = (): Promise<VaultRecord> => {
    if (record.createdBlock !== 0n || deps.creationBlock === undefined) {
      return Promise.resolve(record);
    }
    started ??= deps
      .creationBlock(record)
      .then((block) => (block === null ? record : { ...record, createdBlock: block }));
    return started;
  };

  const metas = await readMetas(deps.pair, record, state.txNonce, to);
  if (metas === null) return { kind: 'items-failed', state };
  const wanted = (candidates: Map<bigint, Candidate>): Candidate[] | null => {
    const chosen: Candidate[] = [];
    for (const [index, meta] of metas.entries()) {
      const candidate = candidates.get(state.txNonce + BigInt(index));
      if (candidate === undefined || !proven(deps.core, candidate, meta)) return null;
      chosen.push(candidate);
    }
    return chosen;
  };

  if (headBlock === null) return { kind: 'items-failed', state };

  const server = await fromServer(deps, record, state, lowest, headBlock);
  let source: 'server' | 'chain' = 'server';
  let from = server.candidates;
  let chosen = server.answered ? wanted(from) : null;
  if (chosen === null) {
    source = 'chain';
    const scanPair = metas.length === 0 ? past.pair : deps.pair;
    const logs = await fromLogs(scanPair, await withStart(), headBlock);
    chosen = logs === null ? null : wanted(logs);
    from = logs ?? new Map<bigint, Candidate>();
  }
  // With nothing waiting the counters alone prove the queue empty; only the history is then
  // incomplete, which readHistory reports.
  if (chosen === null && metas.length === 0) chosen = [];
  if (chosen === null) return { kind: 'items-failed', state };

  const here = new Set(record.queuedHere.map((hash) => hash.toLowerCase()));
  const items: QueueItem[] = chosen.map((candidate, index) => {
    const meta = metas[index];
    const nonce = state.txNonce + BigInt(index);
    const queuedAt = meta?.queuedAt ?? 0n;
    const { unlocksAt, expiresAt } = itemTimes(queuedAt, state);
    const status = itemStatus(queuedAt, state);
    return {
      nonce,
      fields: candidate.fields,
      txHash: candidate.txHash,
      queuedAt,
      unlocksAt,
      expiresAt,
      status,
      executable: nextExecutable(nonce, state.txNonce, status),
      foreign: !here.has(candidate.txHash.toLowerCase()),
    };
  });
  // A server that answered with a list that did not stand up is told to the user once.
  const serverIgnored = source === 'chain' && server.answered;
  if (lowest < state.txNonce && metas.length > 0) {
    onWaiting?.({
      kind: 'ok',
      state,
      items,
      source,
      serverIgnored,
      truncated,
      closed: remembered,
      historyComplete: false,
    });
  }
  const history = await readHistory(
    past,
    lowest < state.txNonce ? await withStart() : record,
    state,
    lowest,
    headBlock,
    from,
    here,
  );
  return {
    kind: 'ok',
    state,
    items,
    source,
    serverIgnored,
    truncated,
    closed: [...history.closed, ...remembered],
    historyComplete: history.historyComplete,
  };
}

import type { Hex } from 'viem';

import type { VaultQueueQuery, VaultQueueResult } from './serverQueue';
import type { ReaderPair } from '../rpc/access';
import type { QueueLog } from '../rpc/reader';
import { readDelayState, readItemMeta, type ItemMeta } from './chainRead';
import type { VaultCore } from './core';
import { itemStatus, itemTimes, nextExecutable, type ItemStatus } from './status';
import type { DelayState, ItemFields, VaultRecord } from './types';

/** The most items the queue view loads, counted from the head of the queue. */
export const maxQueueItems = 500;
const metaBatch = 8;
const logChunkBlocks = 10_000n;
const maxLogChunks = 400;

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
    }
  /** The Delay was read, but the items could not all be proven against it. */
  | { kind: 'items-failed'; state: DelayState }
  | { kind: 'unavailable' };

export interface QueueDeps {
  pair: ReaderPair;
  core: Pick<VaultCore, 'itemHash'>;
  vaultQueue: (query: VaultQueueQuery) => Promise<VaultQueueResult>;
}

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
    let from = record.createdBlock;
    for (let chunk = 0; from <= headBlock && chunk < maxLogChunks; chunk += 1) {
      const to = from + logChunkBlocks - 1n > headBlock ? headBlock : from + logChunkBlocks - 1n;
      const logs: QueueLog[] = await pair[0].queueLogs(record.config.delay, from, to);
      for (const log of logs) {
        if (log.operation !== 0 && log.operation !== 1) continue;
        found.set(log.nonce, {
          txHash: log.txHash,
          fields: { to: log.to, value: log.value, data: log.data, operation: log.operation },
        });
      }
      from = to + 1n;
    }
  } catch {
    return null;
  }
  return found;
}

/**
 * The queue of a vault, as the chain proves it. The server list is only a shortcut: every
 * item is accepted only when the core's hash of its fields equals the hash the Delay stores
 * for that slot. A list that fails this is dropped and the logs are read through the app's
 * own endpoints. Statuses and countdowns use the chain's clock.
 */
export async function loadQueue(deps: QueueDeps, record: VaultRecord): Promise<QueueLoad> {
  const state = await readDelayState(deps.pair, record.config.delay);
  if (state === null) return { kind: 'unavailable' };
  const waiting = state.queueNonce - state.txNonce;
  const to =
    waiting > BigInt(maxQueueItems) ? state.txNonce + BigInt(maxQueueItems) : state.queueNonce;
  const truncated = to < state.queueNonce;
  if (waiting === 0n) {
    // An empty queue asks the server too, so a vault with nothing waiting sends what one with
    // withdrawals does, and a pad vault is read exactly like a real one. The answer is not needed.
    const head = await deps.pair[0].head().then(
      (value) => value.number,
      () => null,
    );
    if (head !== null) await fromServer(deps, record, state, state.txNonce, head);
    return {
      kind: 'ok',
      state,
      items: [],
      source: 'chain',
      serverIgnored: false,
      truncated: false,
    };
  }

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

  const headBlock = await deps.pair[0].head().then(
    (head) => head.number,
    () => null,
  );
  if (headBlock === null) return { kind: 'items-failed', state };

  const server = await fromServer(deps, record, state, state.txNonce, headBlock);
  let source: 'server' | 'chain' = 'server';
  let chosen = server.answered ? wanted(server.candidates) : null;
  if (chosen === null) {
    source = 'chain';
    const logs = await fromLogs(deps.pair, record, headBlock);
    chosen = logs === null ? null : wanted(logs);
  }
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
  return { kind: 'ok', state, items, source, serverIgnored, truncated };
}

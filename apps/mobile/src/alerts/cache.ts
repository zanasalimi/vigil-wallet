import { isAddress } from 'viem';

import type { Flag, FlagKind, FlagsResult, WatcherHead } from '../api/flags';
import type { SignedFailure } from '../api/signedRequest';
import type { Store } from '../store/store';

export const maxCachedFlags = 500;

/**
 * The flag cache and feed cursor belong to the install, not to a persona: both personas read
 * the same public cache, so two cursors never reach the server from one phone.
 */
export interface InstallFlags {
  /** The `next` of the last page fetched, or null before the first fetch. */
  cursor: string | null;
  /** Newest flags by id, oldest first, at most 500. */
  flags: readonly Flag[];
  /** The highest flag id the cache has had to let go of or never saw. */
  droppedThrough: bigint;
  watcherHead: readonly WatcherHead[];
}

export const emptyInstallFlags: InstallFlags = {
  cursor: null,
  flags: [],
  droppedThrough: 0n,
  watcherHead: [],
};

/** Where the install keeps its cache between launches. Public data, readable after first unlock. */
export interface InstallStorage {
  load(): Promise<string | null>;
  save(text: string): Promise<void>;
}

const byId = (a: Flag, b: Flag): number => {
  const left = BigInt(a.id);
  const right = BigInt(b.id);
  return left < right ? -1 : left > right ? 1 : 0;
};

export function mergeFlags(
  state: InstallFlags,
  incoming: readonly Flag[],
  cursor: string,
  watcherHead: readonly WatcherHead[] = state.watcherHead,
): InstallFlags {
  const known = new Map(state.flags.map((item) => [item.id, item]));
  for (const item of incoming) known.set(item.id, item);
  const sorted = [...known.values()].sort(byId);
  const cut = Math.max(0, sorted.length - maxCachedFlags);
  const dropped = sorted.slice(0, cut);
  const last = dropped[dropped.length - 1];
  const droppedThrough =
    last !== undefined && BigInt(last.id) > state.droppedThrough
      ? BigInt(last.id)
      : state.droppedThrough;
  return { cursor, flags: sorted.slice(cut), droppedThrough, watcherHead };
}

interface StoredFlag {
  id: string;
  chain: number;
  address: string;
  kind: FlagKind;
  severity: 'caution' | 'red';
  block: string;
  at: number;
  facts: Flag['facts'];
}

interface StoredCache {
  v: 1;
  cursor: string | null;
  dropped: string;
  heads: { chain: number; block: string }[];
  flags: StoredFlag[];
}

export function encodeInstallFlags(state: InstallFlags): string {
  const stored: StoredCache = {
    v: 1,
    cursor: state.cursor,
    dropped: state.droppedThrough.toString(),
    heads: state.watcherHead.map((head) => ({
      chain: head.chainId,
      block: head.blockNumber.toString(),
    })),
    flags: state.flags.map((item) => ({
      id: item.id,
      chain: item.chainId,
      address: item.address,
      kind: item.kind,
      severity: item.severity,
      block: item.blockNumber.toString(),
      at: item.publishedAtMs,
      facts: item.facts,
    })),
  };
  return JSON.stringify(stored);
}

const isDigits = (value: unknown): value is string =>
  typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value);

/** A cache that cannot be read is dropped: it is public data and the feed can be fetched again. */
export function decodeInstallFlags(text: string): InstallFlags {
  try {
    const parsed = JSON.parse(text) as Partial<StoredCache> | null;
    if (
      parsed?.v !== 1 ||
      !Array.isArray(parsed.flags) ||
      !Array.isArray(parsed.heads) ||
      !isDigits(parsed.dropped) ||
      (parsed.cursor !== null && typeof parsed.cursor !== 'string')
    ) {
      return emptyInstallFlags;
    }
    const flags: Flag[] = [];
    for (const item of parsed.flags) {
      if (
        !isDigits(item.id) ||
        !isDigits(item.block) ||
        !isAddress(item.address) ||
        typeof item.chain !== 'number' ||
        typeof item.at !== 'number'
      ) {
        return emptyInstallFlags;
      }
      flags.push({
        id: item.id,
        chainId: item.chain,
        address: item.address,
        kind: item.kind,
        severity: item.severity === 'caution' ? 'caution' : 'red',
        blockNumber: BigInt(item.block),
        publishedAtMs: item.at,
        facts: item.facts,
      });
    }
    const heads: WatcherHead[] = [];
    for (const head of parsed.heads) {
      if (typeof head.chain !== 'number' || !isDigits(head.block)) return emptyInstallFlags;
      heads.push({ chainId: head.chain, blockNumber: BigInt(head.block) });
    }
    return {
      cursor: parsed.cursor ?? null,
      flags,
      droppedThrough: BigInt(parsed.dropped),
      watcherHead: heads,
    };
  } catch {
    return emptyInstallFlags;
  }
}

const hydrations = new WeakMap<Store<InstallFlags>, Promise<void>>();

/**
 * Brings the cache the install saved, possibly from a background wake, into memory, once per
 * store. Without it the foreground would start from an empty cursor and fetch the whole feed
 * again, so the two paths would not share one cursor.
 */
export function hydrateInstallFlags(
  state: Store<InstallFlags>,
  storage: InstallStorage | null,
): Promise<void> {
  const existing = hydrations.get(state);
  if (existing !== undefined) return existing;
  const task = (async () => {
    if (storage === null) return;
    const text = await storage.load().catch(() => null);
    // A fetch that finished first holds newer flags than the file.
    if (text === null || state.get().cursor !== null) return;
    state.set(decodeInstallFlags(text));
  })();
  hydrations.set(state, task);
  return task;
}

export type SyncOutcome =
  { kind: 'ok'; added: number; restarted: boolean } | { kind: 'failed'; reason: SignedFailure };

export interface SyncDeps {
  fetch: (since: string | undefined) => Promise<FlagsResult>;
  state: Store<InstallFlags>;
  storage: InstallStorage | null;
}

const running = new WeakMap<Store<InstallFlags>, Promise<SyncOutcome>>();

async function run(deps: SyncDeps): Promise<SyncOutcome> {
  const before = deps.state.get();
  const result = await deps.fetch(before.cursor ?? undefined);
  if (!result.ok) return { kind: 'failed', reason: result.reason };
  const known = new Set(before.flags.map((item) => item.id));
  const added = result.flags.filter((item) => !known.has(item.id)).length;
  let next = mergeFlags(before, result.flags, result.next, result.watcherHead);
  if (result.restarted && before.cursor !== null) {
    // Whatever came between the old cursor and the restart is gone for good.
    const lost = isDigits(before.cursor) ? BigInt(before.cursor) : 0n;
    if (lost > next.droppedThrough) next = { ...next, droppedThrough: lost };
  }
  deps.state.set(next);
  await deps.storage?.save(encodeInstallFlags(next)).catch(() => undefined);
  return { kind: 'ok', added, restarted: result.restarted };
}

/**
 * Fetches the signed feed from the install cursor and caches it. Callers that arrive while a
 * fetch is running share it, so a push wake and a foreground poll never double the traffic.
 */
export function syncFlags(deps: SyncDeps): Promise<SyncOutcome> {
  const existing = running.get(deps.state);
  if (existing !== undefined) return existing;
  const task = run(deps).finally(() => {
    running.delete(deps.state);
  });
  running.set(deps.state, task);
  return task;
}

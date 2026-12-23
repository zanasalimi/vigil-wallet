import { isAddress } from 'viem';

import type { Flag, FlagKind, FlagsResult, WatcherHead } from '../api/flags';
import type { SignedFailure } from '../api/signedRequest';
import type { Store } from '../store/store';

export const maxCachedFlags = 500;
/**
 * Vault flags have their own room. One flag is published per queued withdrawal, so anyone who
 * can queue cheap withdrawals on a vault of their own could otherwise push a victim's flag out
 * of the newest-500 window before the victim's phone looks at it.
 */
export const maxCachedVaultFlags = 500;

/**
 * The flag cache and feed cursor belong to the install, not to a persona: both personas read
 * the same public cache, so two cursors never reach the server from one phone.
 */
export interface InstallFlags {
  /** The `next` of the last page fetched, or null before the first fetch. */
  cursor: string | null;
  /** Newest flags by id, oldest first: at most 500, plus vault flags in their own room. */
  flags: readonly Flag[];
  /** The highest flag id the cache has had to let go of or never saw. */
  droppedThrough: bigint;
  watcherHead: readonly WatcherHead[];
  /** Which kinds of alert may raise an operating-system notification. The flags are kept either way. */
  notify: NotifyPreferences;
}

export interface NotifyPreferences {
  /** Contract hacks, upgrades and ownership changes: an approval is at risk. */
  hack: boolean;
  /** Everything about the person's own vaults. */
  activity: boolean;
}

export type NotifyClass = keyof NotifyPreferences;

/** On by default: a lost or unreadable setting must never mean silence. */
export const defaultNotify: NotifyPreferences = { hack: true, activity: true };

export function notifyClassOf(kind: FlagKind): NotifyClass {
  return vaultKinds.has(kind) ? 'activity' : 'hack';
}

export const emptyInstallFlags: InstallFlags = {
  cursor: null,
  flags: [],
  droppedThrough: 0n,
  watcherHead: [],
  notify: defaultNotify,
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

const vaultKinds: ReadonlySet<FlagKind> = new Set([
  'vault_tx_queued',
  'vault_config_change',
  'vault_no_expiry',
]);

const addressKey = (item: Flag): string => `${String(item.chainId)}|${item.address.toLowerCase()}`;

/**
 * Keeps at most `room` flags, giving each address the same share. The share is the largest
 * per-address limit that fits, so a flood on one address costs only that address its oldest
 * flags. Returns what stays and what went, both sorted by id.
 */
function shareRoom(sorted: readonly Flag[], room: number): { kept: Flag[]; dropped: Flag[] } {
  if (sorted.length <= room) return { kept: [...sorted], dropped: [] };
  const groups = new Map<string, Flag[]>();
  for (const item of sorted) {
    const group = groups.get(addressKey(item));
    if (group === undefined) groups.set(addressKey(item), [item]);
    else group.push(item);
  }
  const fits = (limit: number): boolean =>
    [...groups.values()].reduce((sum, group) => sum + Math.min(group.length, limit), 0) <= room;
  let low = 1;
  let high = sorted.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  const keep = new Set<string>();
  for (const group of groups.values()) {
    for (const item of group.slice(Math.max(0, group.length - low))) keep.add(item.id);
  }
  // With a limit of one a group still counts once, so more addresses than room remain: the
  // newest ones win.
  for (const item of sorted) {
    if (keep.size <= room) break;
    keep.delete(item.id);
  }
  return {
    kept: sorted.filter((item) => keep.has(item.id)),
    dropped: sorted.filter((item) => !keep.has(item.id)),
  };
}

export function mergeFlags(
  state: InstallFlags,
  incoming: readonly Flag[],
  cursor: string,
  watcherHead: readonly WatcherHead[] = state.watcherHead,
): InstallFlags {
  const known = new Map(state.flags.map((item) => [item.id, item]));
  for (const item of incoming) known.set(item.id, item);
  const sorted = [...known.values()].sort(byId);
  const others = sorted.filter((item) => !vaultKinds.has(item.kind));
  const cut = Math.max(0, others.length - maxCachedFlags);
  const vault = shareRoom(
    sorted.filter((item) => vaultKinds.has(item.kind)),
    maxCachedVaultFlags,
  );
  const dropped = [...others.slice(0, cut), ...vault.dropped];
  const highest = dropped.reduce(
    (top, item) => (BigInt(item.id) > top ? BigInt(item.id) : top),
    0n,
  );
  const droppedThrough = highest > state.droppedThrough ? highest : state.droppedThrough;
  const flags = [...others.slice(cut), ...vault.kept].sort(byId);
  return { cursor, flags, droppedThrough, watcherHead, notify: state.notify };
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
  notify?: { hack?: unknown; activity?: unknown };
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
    notify: state.notify,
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
      notify: {
        hack: parsed.notify?.hack !== false,
        activity: parsed.notify?.activity !== false,
      },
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

// Enough rounds for the whole retention of a busy feed; past it the next sync goes on.
const maxRounds = 30;

/**
 * Fetches until the feed is complete, so matching runs once over a finished catch-up and a new
 * install does not read the flags that one fetch left out as missed. Each part is saved, so a
 * failure part way keeps what was read and the next sync goes on from it.
 */
async function run(deps: SyncDeps): Promise<SyncOutcome> {
  let added = 0;
  let restarted = false;
  for (let round = 0; round < maxRounds; round += 1) {
    const before = deps.state.get();
    const result = await deps.fetch(before.cursor ?? undefined);
    if (!result.ok) return { kind: 'failed', reason: result.reason };
    const known = new Set(before.flags.map((item) => item.id));
    added += result.flags.filter((item) => !known.has(item.id)).length;
    let next = mergeFlags(before, result.flags, result.next, result.watcherHead);
    if (result.restarted && before.cursor !== null) {
      // Whatever came between the old cursor and the restart is gone for good.
      const lost = isDigits(before.cursor) ? BigInt(before.cursor) : 0n;
      if (lost > next.droppedThrough) next = { ...next, droppedThrough: lost };
    }
    restarted ||= result.restarted;
    deps.state.set(next);
    await deps.storage?.save(encodeInstallFlags(next)).catch(() => undefined);
    if (result.complete) break;
  }
  return { kind: 'ok', added, restarted };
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

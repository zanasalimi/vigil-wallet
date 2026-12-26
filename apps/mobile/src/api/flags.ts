import { isAddress, type Address } from 'viem';

import type { Send, SignedFailure } from './signedRequest';

export type FlagKind =
  | 'proxy_upgrade'
  | 'ownership_change'
  | 'transfer_burst'
  | 'hacked_list'
  | 'vault_tx_queued'
  | 'vault_config_change'
  | 'vault_no_expiry'
  | 'unknown';

/**
 * What the server says about a flag. Advisory only: the app reads the chain before it shows
 * a number or a vault state and never displays free text from here. Only plain values are kept.
 */
export type FlagFacts = Readonly<Record<string, string | number | null>>;

export interface Flag {
  id: string;
  chainId: number;
  address: Address;
  kind: FlagKind;
  severity: 'caution' | 'red';
  blockNumber: bigint;
  publishedAtMs: number;
  facts: FlagFacts;
}

/** The block the watcher has read to on one chain, which is how "watcher last seen" works. */
export interface WatcherHead {
  chainId: number;
  blockNumber: bigint;
}

/** Whether the server's simulator and its node answered on one chain; liveness only. */
export interface SimulationProbe {
  chainId: number;
  ok: boolean;
}

export interface FlagPage {
  flags: readonly Flag[];
  next: string;
  hasMore: boolean;
  watcherHead: readonly WatcherHead[];
  simulation: readonly SimulationProbe[];
}

/** A page exactly as the server sent it and the hash of its request, which the core checks again. */
export interface FeedEnvelope {
  envelope: Uint8Array;
  requestHash: Uint8Array;
}

export type FlagsResult =
  | {
      ok: true;
      flags: readonly Flag[];
      /** The verified pages behind `flags`, in order. The native wake check reads these, not `flags`. */
      pages: readonly FeedEnvelope[];
      next: string;
      /** From the last page, which is the newest answer. */
      watcherHead: readonly WatcherHead[];
      simulation: readonly SimulationProbe[];
      /** The cursor was older than the feed's retention, so the feed started over. */
      restarted: boolean;
      /** False when the page bound cut the fetch short; requesting again from `next` goes on. */
      complete: boolean;
    }
  | { ok: false; reason: SignedFailure };

const maxFlagsPerPage = 500;
// Bounds one fetch, so a long feed or a server that never clears has_more cannot hold it open.
const maxPages = 20;
const knownKinds: readonly string[] = [
  'proxy_upgrade',
  'ownership_change',
  'transfer_burst',
  'hacked_list',
  'vault_tx_queued',
  'vault_config_change',
  'vault_no_expiry',
];

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function digits(value: unknown): bigint | null {
  return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value) ? BigInt(value) : null;
}

function parseFacts(value: unknown): FlagFacts {
  const row = record(value);
  if (row === null) return {};
  const kept: Record<string, string | number | null> = {};
  for (const [key, item] of Object.entries(row)) {
    if (item === null || typeof item === 'string' || typeof item === 'number') kept[key] = item;
  }
  return kept;
}

function parseHeads(value: unknown): WatcherHead[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const heads: WatcherHead[] = [];
  for (const item of value as unknown[]) {
    const row = record(item);
    const chain = digits(row?.['chain_id']);
    const block = digits(row?.['block_number']);
    if (chain === null || block === null) return null;
    heads.push({ chainId: Number(chain), blockNumber: block });
  }
  return heads;
}

function parseSimulation(value: unknown): SimulationProbe[] | null {
  if (!Array.isArray(value)) return null;
  const probes: SimulationProbe[] = [];
  for (const item of value as unknown[]) {
    const row = record(item);
    const chain = digits(row?.['chain_id']);
    const ok = row?.['ok'];
    if (chain === null || typeof ok !== 'boolean') return null;
    probes.push({ chainId: Number(chain), ok });
  }
  return probes;
}

function parseFlag(value: unknown): Flag | null {
  const row = record(value);
  const id = row?.['id'];
  const chain = digits(row?.['chain_id']);
  const block = digits(row?.['block_number']);
  const address = row?.['address'];
  const published = row?.['published_at'];
  if (
    typeof id !== 'string' ||
    digits(id) === null ||
    chain === null ||
    block === null ||
    typeof address !== 'string' ||
    !isAddress(address) ||
    typeof published !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(published)
  ) {
    return null;
  }
  const publishedAtMs = Date.parse(published);
  if (Number.isNaN(publishedAtMs)) return null;
  const kind = row?.['kind'];
  return {
    id,
    chainId: Number(chain),
    address,
    // An unknown kind stays unknown and an unknown severity reads as the worse one.
    kind: typeof kind === 'string' && knownKinds.includes(kind) ? (kind as FlagKind) : 'unknown',
    severity: row?.['severity'] === 'caution' ? 'caution' : 'red',
    blockNumber: block,
    publishedAtMs,
    facts: parseFacts(row?.['facts']),
  };
}

/** Strict reader for a verified `/v1/flags` body. Any malformed flag rejects the page. */
export function parseFlags(text: string): FlagPage | null {
  let root: Record<string, unknown> | null;
  try {
    root = record(JSON.parse(text));
  } catch {
    return null;
  }
  const list = root?.['flags'];
  const next = root?.['next'];
  const hasMore = root?.['has_more'];
  if (
    !Array.isArray(list) ||
    list.length > maxFlagsPerPage ||
    typeof next !== 'string' ||
    typeof hasMore !== 'boolean'
  ) {
    return null;
  }
  const flags: Flag[] = [];
  for (const item of list as unknown[]) {
    const flag = parseFlag(item);
    if (flag === null) return null;
    flags.push(flag);
  }
  const watcherHead = parseHeads(root?.['watcher_head']);
  if (watcherHead === null) return null;
  // Unlike the watcher heads, this field is required: a feed without it is not one this app trusts.
  const simulation = parseSimulation(root?.['simulation']);
  if (simulation === null) return null;
  return { flags, next, hasMore, watcherHead, simulation };
}

async function collect(send: Send, since: string | undefined): Promise<FlagsResult> {
  const flags: Flag[] = [];
  const pages: FeedEnvelope[] = [];
  let cursor = since;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await send({
      method: 'GET',
      path: '/v1/flags',
      ...(cursor === undefined ? {} : { query: `since=${encodeURIComponent(cursor)}` }),
    });
    if (!result.ok) return result;
    const parsed = parseFlags(new TextDecoder().decode(result.body));
    if (parsed === null) return { ok: false, reason: 'unverified' };
    flags.push(...parsed.flags);
    pages.push({ envelope: result.envelope, requestHash: result.requestHash });
    // At the page bound the verified pages are kept with their cursor, so a feed longer than one
    // fetch is caught up over the next polls instead of failing every time from the start.
    if (!parsed.hasMore || page === maxPages - 1) {
      return {
        ok: true,
        flags,
        pages,
        next: parsed.next,
        watcherHead: parsed.watcherHead,
        simulation: parsed.simulation,
        restarted: false,
        complete: !parsed.hasMore,
      };
    }
    cursor = parsed.next;
  }
  return { ok: false, reason: 'unavailable' };
}

/**
 * The global flag feed from `since`, every page of it. A cursor older than the retention
 * restarts from the current flags; any other failure returns nothing rather than part of a feed.
 */
export async function fetchFlags(send: Send, since: string | undefined): Promise<FlagsResult> {
  const result = await collect(send, since);
  if (!result.ok && result.reason === 'gone' && since !== undefined) {
    const restarted = await collect(send, undefined);
    return restarted.ok ? { ...restarted, restarted: true } : restarted;
  }
  return result;
}

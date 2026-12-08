import { isAddress, type Address } from 'viem';

import type { Send, SignedFailure } from './signedRequest';

export type FlagKind =
  | 'proxy_upgrade'
  | 'ownership_change'
  | 'transfer_burst'
  | 'hacked_list'
  | 'vault_tx_queued'
  | 'vault_config_change'
  | 'unknown';

export interface Flag {
  id: string;
  chainId: number;
  address: Address;
  kind: FlagKind;
  severity: 'caution' | 'red';
  blockNumber: bigint;
  publishedAtMs: number;
}

export interface FlagPage {
  flags: readonly Flag[];
  next: string;
  hasMore: boolean;
}

export type FlagsResult =
  { ok: true; flags: readonly Flag[]; next: string } | { ok: false; reason: SignedFailure };

const maxFlagsPerPage = 500;
// 90 days of retention at 500 per page is far beyond what a feed holds; the bound stops a
// server that never clears has_more.
const maxPages = 20;
const knownKinds: readonly string[] = [
  'proxy_upgrade',
  'ownership_change',
  'transfer_burst',
  'hacked_list',
  'vault_tx_queued',
  'vault_config_change',
];

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function digits(value: unknown): bigint | null {
  return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value) ? BigInt(value) : null;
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
  return { flags, next, hasMore };
}

async function collect(send: Send, since: string | undefined): Promise<FlagsResult> {
  const flags: Flag[] = [];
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
    if (!parsed.hasMore) return { ok: true, flags, next: parsed.next };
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
  return !result.ok && result.reason === 'gone' && since !== undefined
    ? collect(send, undefined)
    : result;
}

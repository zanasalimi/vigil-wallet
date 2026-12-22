import { getAddress, isAddress, type Address, type Hex } from 'viem';

import type { Send } from '../api/signedRequest';
import { fromHex, toHex } from '../api/encoding';

const minBlockMargin = 64n;
const timeoutMs = 12_000;
const maxItems = 200;

/** One item the server found in the Delay's logs. Advisory until it matches the chain. */
export interface ServerQueueItem {
  nonce: bigint;
  txHash: Hex;
  to: Address;
  value: bigint;
  /** Null when the call data was over 4 KiB and the app has to read the log itself. */
  data: Hex | null;
  operation: 0 | 1;
  /** Sender of the queueing transaction, used only to say "Queued from this phone". */
  txFrom: Address | null;
}

export interface ServerQueue {
  queueNonce: bigint;
  txNonce: bigint;
  cooldown: bigint;
  expiration: bigint;
  items: readonly ServerQueueItem[];
  toNonce: bigint;
  hasMore: boolean;
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function decimal(value: unknown): bigint | null {
  return typeof value === 'string' && /^\d{1,78}$/.test(value) ? BigInt(value) : null;
}

function address(value: unknown): Address | null {
  return typeof value === 'string' && isAddress(value, { strict: false })
    ? getAddress(value)
    : null;
}

function base64UrlToHex(text: string): Hex | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const standard = text.replace(/-/g, '+').replace(/_/g, '/');
  const padded = standard.padEnd(Math.ceil(standard.length / 4) * 4, '=');
  try {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return `0x${toHex(bytes)}`;
  } catch {
    return null;
  }
}

function parseItem(value: unknown): ServerQueueItem | null {
  const raw = record(value);
  if (raw === null) return null;
  const nonce = decimal(raw['nonce']);
  const itemValue = decimal(raw['value']);
  const to = address(raw['to']);
  const hash = typeof raw['tx_hash'] === 'string' ? raw['tx_hash'].replace(/^0x/, '') : '';
  const operation = raw['operation'];
  const data = raw['data'];
  if (nonce === null || itemValue === null || to === null) return null;
  if (fromHex(hash) === null || hash.length !== 64) return null;
  if (operation !== 0 && operation !== 1) return null;
  let decoded: Hex | null = null;
  if (data !== null) {
    if (typeof data !== 'string') return null;
    decoded = base64UrlToHex(data);
    if (decoded === null) return null;
  }
  const from = raw['tx_from'];
  const txFrom = from === null || from === undefined ? null : address(from);
  if (from !== null && from !== undefined && txFrom === null) return null;
  return {
    nonce,
    txHash: `0x${hash.toLowerCase()}`,
    to,
    value: itemValue,
    data: decoded,
    operation,
    txFrom,
  };
}

/** Strict parse of the signed body. Anything off is treated as no answer at all. */
export function parseServerQueue(body: Uint8Array): ServerQueue | null {
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
  const raw = record(json);
  if (raw === null) return null;
  const queueNonce = decimal(raw['queue_nonce']);
  const txNonce = decimal(raw['tx_nonce']);
  const cooldown = decimal(raw['cooldown']);
  const expiration = decimal(raw['expiration']);
  const toNonce = decimal(raw['to_nonce']);
  const list = raw['items'];
  const hasMore = raw['has_more'];
  if (
    queueNonce === null ||
    txNonce === null ||
    cooldown === null ||
    expiration === null ||
    toNonce === null ||
    typeof hasMore !== 'boolean' ||
    !Array.isArray(list) ||
    list.length > maxItems
  ) {
    return null;
  }
  const items = list.map(parseItem);
  if (items.some((item) => item === null)) return null;
  return {
    queueNonce,
    txNonce,
    cooldown,
    expiration,
    items: items as ServerQueueItem[],
    toNonce,
    hasMore,
  };
}

export interface VaultQueueQuery {
  chainId: number;
  safe: Address;
  delay: Address;
  fromNonce: bigint;
  /** Newest block from the app's own readers. */
  headBlock: bigint;
}

export type VaultQueueResult =
  | { ok: true; page: ServerQueue }
  | { ok: false; reason: 'offline' | 'unavailable' | 'rate-limited' };

/**
 * One page of `POST /v1/vaults/queue`. The vault travels in the body, never in a URL. The
 * page is an accelerator: the caller checks every item against the chain before using it.
 */
export async function requestVaultQueue(
  send: Send,
  query: VaultQueueQuery,
): Promise<VaultQueueResult> {
  const minBlock = query.headBlock < minBlockMargin ? 0n : query.headBlock - minBlockMargin;
  const result = await send({
    method: 'POST',
    path: '/v1/vaults/queue',
    body: JSON.stringify({
      chain_id: String(query.chainId),
      safe: query.safe,
      delay_module: query.delay,
      from_nonce: query.fromNonce.toString(),
    }),
    binding: { kind: 'chain', chainId: BigInt(query.chainId), minBlock },
    timeoutMs,
  });
  if (!result.ok) {
    if (result.reason === 'offline' || result.reason === 'rate-limited') {
      return { ok: false, reason: result.reason };
    }
    return { ok: false, reason: 'unavailable' };
  }
  const page = parseServerQueue(result.body);
  return page === null ? { ok: false, reason: 'unavailable' } : { ok: true, page };
}

/** Adds the vault to the public watch set for 30 days; nothing about the caller is sent. */
export async function requestVaultWatch(
  send: Send,
  vault: { chainId: number; safe: Address; delay: Address },
): Promise<boolean> {
  const result = await send({
    method: 'POST',
    path: '/v1/vaults/watch',
    body: JSON.stringify({
      chain_id: String(vault.chainId),
      safe: vault.safe,
      delay_module: vault.delay,
    }),
    unsigned: true,
    timeoutMs,
  });
  return result.ok;
}

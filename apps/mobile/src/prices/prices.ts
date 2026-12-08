import { isAddress, type Address } from 'viem';

import type { SignedRequest, SignedResult } from '../net/signedRequest';

export interface PriceEntry {
  chainId: number;
  token: Address | null;
  usdE18: bigint;
  usd24hAgoE18: bigint | null;
}

export interface PriceSnapshot {
  entries: readonly PriceEntry[];
  /** When the server last refreshed its source, in milliseconds. Staleness counts from here. */
  asOfMs: number;
}

export type HistoryRange = 'hour' | 'day' | 'week' | 'month' | 'year';

export interface PricePoint {
  atMs: number;
  usdE18: bigint;
}

export type PriceFreshness = 'fresh' | 'stale' | 'unavailable';

type Send = (request: SignedRequest) => Promise<SignedResult>;
export type PriceFailure = Extract<SignedResult, { ok: false }>;

const maxEntries = 4000;
const maxPoints = 400;
const staleAfterMs = 15 * 60_000;
const unavailableAfterMs = 24 * 60 * 60_000;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function digits(value: unknown): bigint | null {
  return typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value) ? BigInt(value) : null;
}

function timestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    return record(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Strict reader for the `/v1/prices` body. Anything unexpected makes the whole list unusable. */
export function parsePrices(text: string): PriceSnapshot | null {
  const root = parseJson(text);
  const list = root?.['prices'];
  const asOfMs = timestamp(root?.['as_of']);
  if (!Array.isArray(list) || list.length > maxEntries || asOfMs === null) return null;
  const entries: PriceEntry[] = [];
  for (const item of list as unknown[]) {
    const row = record(item);
    const chain = digits(row?.['chain_id']);
    const price = digits(row?.['usd_e18']);
    const token = row?.['token'];
    const before = row?.['usd_24h_ago_e18'];
    const beforeValue = before === null ? null : digits(before);
    const tokenValid = token === null || (typeof token === 'string' && isAddress(token));
    if (
      chain === null ||
      price === null ||
      !tokenValid ||
      (before !== null && beforeValue === null)
    ) {
      return null;
    }
    entries.push({
      chainId: Number(chain),
      token,
      usdE18: price,
      usd24hAgoE18: beforeValue,
    });
  }
  return { entries, asOfMs };
}

export function priceFor(
  snapshot: PriceSnapshot,
  chainId: number,
  token: string | null,
): PriceEntry | undefined {
  return snapshot.entries.find(
    (entry) =>
      entry.chainId === chainId &&
      (token === null ? entry.token === null : entry.token?.toLowerCase() === token.toLowerCase()),
  );
}

/** How much a price can be trusted for display, counted from the server's `as_of`. */
export function freshnessOf(asOfMs: number, nowMs: number): PriceFreshness {
  const age = nowMs - asOfMs;
  if (age >= unavailableAfterMs) return 'unavailable';
  return age >= staleAfterMs ? 'stale' : 'fresh';
}

export type PriceResult = { ok: true; snapshot: PriceSnapshot } | PriceFailure;

export async function fetchPrices(send: Send): Promise<PriceResult> {
  const result = await send({ method: 'GET', path: '/v1/prices' });
  if (!result.ok) return result;
  const snapshot = parsePrices(new TextDecoder().decode(result.body));
  return snapshot === null ? { ok: false, reason: 'unverified' } : { ok: true, snapshot };
}

export interface PriceHistory {
  points: readonly PricePoint[];
  asOfMs: number;
}

export function parseHistory(text: string): PriceHistory | null {
  const root = parseJson(text);
  const list = root?.['points'];
  const asOfMs = timestamp(root?.['as_of']);
  if (!Array.isArray(list) || list.length > maxPoints || asOfMs === null) return null;
  const points: PricePoint[] = [];
  for (const item of list as unknown[]) {
    const row = record(item);
    const atMs = timestamp(row?.['t']);
    const price = digits(row?.['usd_e18']);
    if (atMs === null || price === null) return null;
    const last = points.at(-1);
    if (last !== undefined && atMs <= last.atMs) return null;
    points.push({ atMs, usdE18: price });
  }
  return { points, asOfMs };
}

export type HistoryResult = { ok: true; history: PriceHistory } | PriceFailure;

/** The token goes in the body so it never reaches an access log (contract). */
export async function fetchHistory(
  send: Send,
  query: { chainId: number; token: string | null; range: HistoryRange },
): Promise<HistoryResult> {
  const result = await send({
    method: 'POST',
    path: '/v1/prices/history',
    body: JSON.stringify({
      chain_id: String(query.chainId),
      token: query.token,
      range: query.range,
    }),
  });
  if (!result.ok) return result;
  const history = parseHistory(new TextDecoder().decode(result.body));
  return history === null ? { ok: false, reason: 'unverified' } : { ok: true, history };
}

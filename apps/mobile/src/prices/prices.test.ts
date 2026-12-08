import {
  fetchHistory,
  fetchPrices,
  freshnessOf,
  parseHistory,
  parsePrices,
  priceFor,
  type PriceSnapshot,
} from './prices';

const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const body = JSON.stringify({
  prices: [
    {
      chain_id: '1',
      token: null,
      usd_e18: '3686100000000000000000',
      usd_24h_ago_e18: '3631620000000000000000',
    },
    { chain_id: '1', token: usdc, usd_e18: '999870000000000000', usd_24h_ago_e18: null },
  ],
  as_of: '2026-12-08T10:00:00Z',
});

describe('parsePrices', () => {
  it('reads entries into bigint prices', () => {
    const snapshot = parsePrices(body);
    expect(snapshot?.asOfMs).toBe(Date.parse('2026-12-08T10:00:00Z'));
    expect(snapshot?.entries).toEqual([
      {
        chainId: 1,
        token: null,
        usdE18: 3686100000000000000000n,
        usd24hAgoE18: 3631620000000000000000n,
      },
      { chainId: 1, token: usdc, usdE18: 999870000000000000n, usd24hAgoE18: null },
    ]);
  });

  it.each([
    ['not json', 'oops'],
    ['no prices', '{"as_of":"2026-12-08T10:00:00Z"}'],
    ['bad as_of', '{"prices":[],"as_of":"yesterday"}'],
    [
      'non-digit price',
      JSON.stringify({
        prices: [{ chain_id: '1', token: null, usd_e18: '1.5', usd_24h_ago_e18: null }],
        as_of: '2026-12-08T10:00:00Z',
      }),
    ],
    [
      'negative price',
      JSON.stringify({
        prices: [{ chain_id: '1', token: null, usd_e18: '-5', usd_24h_ago_e18: null }],
        as_of: '2026-12-08T10:00:00Z',
      }),
    ],
    [
      'bad token',
      JSON.stringify({
        prices: [{ chain_id: '1', token: '0x12', usd_e18: '5', usd_24h_ago_e18: null }],
        as_of: '2026-12-08T10:00:00Z',
      }),
    ],
    [
      'numeric chain id',
      JSON.stringify({
        prices: [{ chain_id: 1, token: null, usd_e18: '5', usd_24h_ago_e18: null }],
        as_of: '2026-12-08T10:00:00Z',
      }),
    ],
  ])('rejects %s', (_label, text) => {
    expect(parsePrices(text)).toBeNull();
  });

  it('rejects more than 4,000 entries', () => {
    const entry = { chain_id: '1', token: null, usd_e18: '5', usd_24h_ago_e18: null };
    const text = JSON.stringify({
      prices: Array.from({ length: 4001 }, () => entry),
      as_of: '2026-12-08T10:00:00Z',
    });
    expect(parsePrices(text)).toBeNull();
  });
});

describe('priceFor', () => {
  const parsed = parsePrices(body);
  if (parsed === null) throw new Error('fixture body must parse');
  const snapshot: PriceSnapshot = parsed;

  it('finds native and token prices, comparing addresses case-insensitively', () => {
    expect(priceFor(snapshot, 1, null)?.usdE18).toBe(3686100000000000000000n);
    expect(priceFor(snapshot, 1, usdc.toLowerCase())?.usdE18).toBe(999870000000000000n);
    expect(priceFor(snapshot, 10, null)).toBeUndefined();
  });
});

describe('freshnessOf', () => {
  const asOf = Date.parse('2026-12-08T10:00:00Z');
  const minute = 60_000;

  it('is fresh up to 15 minutes, stale after, unavailable after 24 hours', () => {
    expect(freshnessOf(asOf, asOf + 14 * minute)).toBe('fresh');
    expect(freshnessOf(asOf, asOf + 15 * minute)).toBe('stale');
    expect(freshnessOf(asOf, asOf + 24 * 60 * minute - 1)).toBe('stale');
    expect(freshnessOf(asOf, asOf + 24 * 60 * minute)).toBe('unavailable');
  });
});

describe('fetchPrices', () => {
  it('requests the price list and parses the verified body', async () => {
    const seen: unknown[] = [];
    const result = await fetchPrices((request) => {
      seen.push(request);
      return Promise.resolve({ ok: true, body: new TextEncoder().encode(body) });
    });
    expect(seen).toEqual([{ method: 'GET', path: '/v1/prices' }]);
    expect(result.ok).toBe(true);
  });

  it('keeps the failure reason when the request fails', async () => {
    expect(await fetchPrices(() => Promise.resolve({ ok: false, reason: 'offline' }))).toEqual({
      ok: false,
      reason: 'offline',
    });
  });

  it('treats a verified but malformed body as unverified', async () => {
    const result = await fetchPrices(() =>
      Promise.resolve({ ok: true, body: new TextEncoder().encode('{}') }),
    );
    expect(result).toEqual({ ok: false, reason: 'unverified' });
  });
});

describe('history', () => {
  const history = JSON.stringify({
    points: [
      { t: '2026-12-01T10:00:00Z', usd_e18: '3512400000000000000000' },
      { t: '2026-12-02T10:00:00Z', usd_e18: '3600000000000000000000' },
    ],
    as_of: '2026-12-08T10:00:00Z',
  });

  it('parses ascending points', () => {
    expect(parseHistory(history)?.points).toEqual([
      { atMs: Date.parse('2026-12-01T10:00:00Z'), usdE18: 3512400000000000000000n },
      { atMs: Date.parse('2026-12-02T10:00:00Z'), usdE18: 3600000000000000000000n },
    ]);
  });

  it('rejects points that are not strictly ascending', () => {
    const bad = JSON.stringify({
      points: [
        { t: '2026-12-02T10:00:00Z', usd_e18: '1' },
        { t: '2026-12-02T10:00:00Z', usd_e18: '2' },
      ],
      as_of: '2026-12-08T10:00:00Z',
    });
    expect(parseHistory(bad)).toBeNull();
  });

  it('sends the token in the body and never in the path', async () => {
    const seen: { path: string; body?: string }[] = [];
    await fetchHistory(
      (request) => {
        seen.push(request);
        return Promise.resolve({ ok: true, body: new TextEncoder().encode(history) });
      },
      { chainId: 1, token: usdc, range: 'week' },
    );
    expect(seen[0]?.path).toBe('/v1/prices/history');
    expect(JSON.parse(seen[0]?.body ?? '')).toEqual({ chain_id: '1', token: usdc, range: 'week' });
  });
});

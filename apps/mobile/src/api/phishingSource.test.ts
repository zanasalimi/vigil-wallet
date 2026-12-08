import { verifiedBody } from '../../test/fakes/signed';
import { PhishingList, syncPhishingList } from '../walletconnect/phishing';
import { createPhishingSource, parsePhishingPage } from './phishingSource';
import type { Send, SignedRequest, SignedResult } from './signedRequest';

const page = {
  block_add: ['uniswap-claim.example'],
  block_remove: [],
  allow_add: ['uniswap.org'],
  allow_remove: [],
  next: '88412',
  has_more: true,
  source_updated_at: '2026-12-08T09:40:00Z',
};

describe('parsePhishingPage', () => {
  it('reads a page as the contract defines it', () => {
    expect(parsePhishingPage(JSON.stringify(page))).toEqual({
      blockAdd: ['uniswap-claim.example'],
      blockRemove: [],
      allowAdd: ['uniswap.org'],
      allowRemove: [],
      next: '88412',
      hasMore: true,
      sourceUpdatedAt: Date.parse('2026-12-08T09:40:00Z') / 1000,
    });
  });

  it('ignores unknown fields', () => {
    expect(parsePhishingPage(JSON.stringify({ ...page, extra: 1 }))).not.toBeNull();
  });

  it.each([
    ['not json', 'nope'],
    ['an array', '[]'],
    ['a list that is not strings', JSON.stringify({ ...page, block_add: [1] })],
    ['a missing list', JSON.stringify({ ...page, allow_remove: undefined })],
    ['a missing cursor', JSON.stringify({ ...page, next: undefined })],
    ['a cursor that is not a string', JSON.stringify({ ...page, next: 5 })],
    ['a has_more that is not a boolean', JSON.stringify({ ...page, has_more: 'no' })],
    ['a malformed time', JSON.stringify({ ...page, source_updated_at: 'yesterday' })],
    [
      'more than 5000 domains in total',
      JSON.stringify({
        ...page,
        block_add: Array.from({ length: 3000 }, (_, i) => `a${String(i)}.example`),
        allow_add: Array.from({ length: 2001 }, (_, i) => `b${String(i)}.example`),
      }),
    ],
  ])('rejects %s', (_name, text) => {
    expect(parsePhishingPage(text)).toBeNull();
  });
});

function sender(results: SignedResult[]) {
  const requests: SignedRequest[] = [];
  const queue = [...results];
  const send: Send = (request) => {
    requests.push(request);
    return Promise.resolve(queue.shift() ?? { ok: false, reason: 'unavailable' });
  };
  return { send, requests };
}

describe('createPhishingSource', () => {
  it('requests the first page without a cursor and later pages with it', async () => {
    const { send, requests } = sender([
      verifiedBody(JSON.stringify(page)),
      verifiedBody(JSON.stringify(page)),
    ]);
    const source = createPhishingSource(send);
    await source.fetchPage(undefined);
    await source.fetchPage('88412');
    expect(requests[0]).toMatchObject({ method: 'GET', path: '/v1/phishing-domains' });
    expect(requests[0]?.query).toBeUndefined();
    expect(requests[1]?.query).toBe('since=88412');
  });

  it('percent-encodes the cursor so the query stays printable ASCII', async () => {
    const { send, requests } = sender([verifiedBody(JSON.stringify(page))]);
    await createPhishingSource(send).fetchPage('a b&c');
    expect(requests[0]?.query).toBe('since=a%20b%26c');
  });

  it("returns 'gone' for a cursor past the retention", async () => {
    const { send } = sender([{ ok: false, reason: 'gone' }]);
    expect(await createPhishingSource(send).fetchPage('1')).toBe('gone');
  });

  it.each(['unverified', 'unavailable', 'offline', 'timeout', 'rejected', 'rate-limited'] as const)(
    'throws on %s so a half-applied list is never used',
    async (reason) => {
      const { send } = sender([{ ok: false, reason }]);
      await expect(createPhishingSource(send).fetchPage(undefined)).rejects.toThrow(reason);
    },
  );

  it('throws on a verified body that does not parse', async () => {
    const { send } = sender([verifiedBody('{}')]);
    await expect(createPhishingSource(send).fetchPage(undefined)).rejects.toThrow('unverified');
  });

  it('feeds the list sync: pages apply only after the last one verified', async () => {
    const second = { ...page, block_add: ['b.example'], allow_add: [], has_more: false, next: '2' };
    const { send } = sender([
      verifiedBody(JSON.stringify(page)),
      verifiedBody(JSON.stringify(second)),
    ]);
    const list = await syncPhishingList(PhishingList.empty(), createPhishingSource(send));
    expect(list.check('uniswap-claim.example')).toBe('blocked');
    expect(list.check('b.example')).toBe('blocked');
    expect(list.cursor).toBe('2');
  });

  it('keeps the bundled list when the first page fails to verify', async () => {
    const bundled = PhishingList.fromSnapshot({
      block: ['old.example'],
      allow: [],
      cursor: '1',
      sourceUpdatedAt: 1_700_000_000,
    });
    const { send } = sender([{ ok: false, reason: 'unverified' }]);
    const list = await syncPhishingList(bundled, createPhishingSource(send));
    expect(list).toBe(bundled);
  });
});

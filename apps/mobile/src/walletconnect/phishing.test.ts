import { PhishingList, syncPhishingList, type PhishingPage, type PhishingSource } from './phishing';

const day = 86_400;
const now = 1_800_000_000;

function page(partial: Partial<PhishingPage>): PhishingPage {
  return {
    blockAdd: [],
    blockRemove: [],
    allowAdd: [],
    allowRemove: [],
    next: '1',
    hasMore: false,
    sourceUpdatedAt: now,
    ...partial,
  };
}

function listWith(blockAdd: string[], allowAdd: string[] = []): PhishingList {
  const list = PhishingList.empty();
  return list.applied([page({ blockAdd, allowAdd })], false);
}

describe('PhishingList.check', () => {
  it('blocks a listed host and any subdomain of a listed domain', () => {
    const list = listWith(['uniswap-claim.example']);
    expect(list.check('uniswap-claim.example')).toBe('blocked');
    expect(list.check('app.uniswap-claim.example')).toBe('blocked');
    expect(list.check('uniswap.org')).toBe('clear');
  });

  it('honours the allowlist over the blocklist', () => {
    const list = listWith(['example.org'], ['app.example.org']);
    expect(list.check('app.example.org')).toBe('clear');
    expect(list.check('evil.example.org')).toBe('blocked');
  });

  it('checks the A-label form of an IDN', () => {
    const list = listWith(['xn--uniswp-7nf.org']);
    expect(list.check('xn--uniswp-7nf.org')).toBe('blocked');
  });
});

describe('PhishingList.freshness', () => {
  it('is fresh up to seven days after the source was updated', () => {
    const list = listWith([]);
    expect(list.freshness(now + 6 * day)).toBe('fresh');
    expect(list.freshness(now + 8 * day)).toBe('stale');
  });

  it('is unavailable when no list has ever loaded', () => {
    expect(PhishingList.empty().freshness(now)).toBe('unavailable');
  });
});

describe('PhishingList.applied', () => {
  it('applies removals and moves the cursor', () => {
    const first = listWith(['a.example', 'b.example']);
    const next = first.applied(
      [page({ blockRemove: ['a.example'], blockAdd: ['c.example'], next: '9' })],
      true,
    );
    expect(next.check('a.example')).toBe('clear');
    expect(next.check('b.example')).toBe('blocked');
    expect(next.check('c.example')).toBe('blocked');
    expect(next.cursor).toBe('9');
    expect(first.check('a.example')).toBe('blocked');
  });

  it('rejects a page with a malformed domain whole', () => {
    expect(() => listWith(['UPPER.example'])).toThrow('invalid_page');
    expect(() => listWith(['*.example'])).toThrow('invalid_page');
    expect(() => listWith(['trailing.example.'])).toThrow('invalid_page');
  });
});

describe('syncPhishingList', () => {
  function source(
    pages: (PhishingPage | 'gone')[],
  ): PhishingSource & { calls: (string | undefined)[] } {
    const calls: (string | undefined)[] = [];
    let index = 0;
    return {
      calls,
      fetchPage: (since) => {
        calls.push(since);
        const next = pages[index];
        index += 1;
        return Promise.resolve(next ?? 'gone');
      },
    };
  }

  it('follows has_more and switches only after the last page', async () => {
    const src = source([
      page({ blockAdd: ['a.example'], next: '1', hasMore: true }),
      page({ blockAdd: ['b.example'], next: '2' }),
    ]);
    const result = await syncPhishingList(PhishingList.empty(), src);
    expect(src.calls).toEqual([undefined, '1']);
    expect(result.check('a.example')).toBe('blocked');
    expect(result.check('b.example')).toBe('blocked');
  });

  it('starts again from scratch when the cursor is gone', async () => {
    const base = listWith(['old.example']).applied([page({ next: '5' })], true);
    const src = source(['gone', page({ blockAdd: ['new.example'], next: '8' })]);
    const result = await syncPhishingList(base, src);
    expect(src.calls).toEqual(['5', undefined]);
    expect(result.check('old.example')).toBe('clear');
    expect(result.check('new.example')).toBe('blocked');
  });

  it('keeps the current list when a page fails', async () => {
    const base = listWith(['old.example']);
    const failing: PhishingSource = { fetchPage: () => Promise.reject(new Error('offline')) };
    const result = await syncPhishingList(base, failing);
    expect(result).toBe(base);
  });

  it('keeps the current list when a later page is malformed', async () => {
    const base = listWith(['old.example']);
    const src = source([
      page({ blockAdd: ['a.example'], hasMore: true, next: '1' }),
      page({ blockAdd: ['BAD'] }),
    ]);
    const result = await syncPhishingList(base, src);
    expect(result).toBe(base);
  });
});

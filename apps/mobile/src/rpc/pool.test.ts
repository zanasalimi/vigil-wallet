import { EndpointPool } from './pool';

const urls = ['https://a.example', 'https://b.example', 'https://c.example'] as const;

function makePool(extra: Partial<ConstructorParameters<typeof EndpointPool>[1]> = {}) {
  let now = 0;
  const pool = new EndpointPool(urls, { now: () => now, ...extra });
  return {
    pool,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('EndpointPool', () => {
  it('rotates the first choice so load spreads over built-in endpoints', () => {
    const { pool } = makePool();
    const firsts = [pool.pick(1)[0], pool.pick(1)[0], pool.pick(1)[0], pool.pick(1)[0]];
    expect(new Set(firsts).size).toBe(3);
  });

  it('prefers user endpoints for display reads', () => {
    const { pool } = makePool({ userUrls: ['https://mine.example'] });
    expect(pool.pick(1)).toEqual(['https://mine.example']);
  });

  it('always includes a built-in endpoint when asked for sources that gate signing', () => {
    const { pool } = makePool({ userUrls: ['https://mine.example', 'https://mine2.example'] });
    const picked = pool.pickForSigning();
    expect(picked).toHaveLength(2);
    expect(picked.some((url) => urls.includes(url as (typeof urls)[number]))).toBe(true);
  });

  it('marks an endpoint down for 60 seconds after three failures in a row', () => {
    const { pool, advance } = makePool();
    for (let i = 0; i < 3; i += 1) pool.recordFailure(urls[0]);
    expect(pool.isDown(urls[0])).toBe(true);
    expect(pool.pick(3)).not.toContain(urls[0]);
    advance(59_999);
    expect(pool.isDown(urls[0])).toBe(true);
    advance(2);
    expect(pool.isDown(urls[0])).toBe(false);
  });

  it('doubles the pause on each repeat up to 15 minutes', () => {
    const { pool, advance } = makePool();
    const fail = () => {
      for (let i = 0; i < 3; i += 1) pool.recordFailure(urls[0]);
    };
    fail();
    advance(60_001);
    fail();
    advance(119_999);
    expect(pool.isDown(urls[0])).toBe(true);
    advance(2);
    expect(pool.isDown(urls[0])).toBe(false);
    for (let round = 0; round < 12; round += 1) {
      fail();
      advance(15 * 60_000 + 1);
    }
    fail();
    advance(15 * 60_000 - 1);
    expect(pool.isDown(urls[0])).toBe(true);
    advance(2);
    expect(pool.isDown(urls[0])).toBe(false);
  });

  it('resets after a success', () => {
    const { pool } = makePool();
    pool.recordFailure(urls[0]);
    pool.recordFailure(urls[0]);
    pool.recordSuccess(urls[0]);
    pool.recordFailure(urls[0]);
    expect(pool.isDown(urls[0])).toBe(false);
  });

  it('reports when every endpoint is down', () => {
    const { pool } = makePool();
    for (const url of urls) for (let i = 0; i < 3; i += 1) pool.recordFailure(url);
    expect(pool.allDown()).toBe(true);
    expect(pool.pick(2)).toEqual([]);
  });

  it('disables a user endpoint that reports another chain', () => {
    const { pool } = makePool({ userUrls: ['https://mine.example'] });
    pool.disable('https://mine.example');
    expect(pool.pick(1)[0]).not.toBe('https://mine.example');
  });

  it('brings every rested endpoint back at once when the backoff is reset', () => {
    const { pool } = makePool();
    for (const url of urls) for (let i = 0; i < 3; i += 1) pool.recordFailure(url);
    expect(pool.allDown()).toBe(true);
    pool.resetBackoff();
    expect(pool.allDown()).toBe(false);
  });

  it('starts the pauses over after a reset', () => {
    const { pool, advance } = makePool();
    const url = urls[0];
    for (let i = 0; i < 6; i += 1) pool.recordFailure(url);
    pool.resetBackoff();
    for (let i = 0; i < 3; i += 1) pool.recordFailure(url);
    advance(60_000);
    expect(pool.isDown(url)).toBe(false);
  });

  it('keeps an endpoint that was taken out for good', () => {
    const { pool } = makePool();
    pool.disable(urls[0]);
    pool.resetBackoff();
    expect(pool.isDown(urls[0])).toBe(true);
  });
});

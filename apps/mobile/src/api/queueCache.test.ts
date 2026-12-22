import type { VaultQueueQuery, VaultQueueResult } from '../vaults/serverQueue';
import { createQueueCache } from './queueCache';

const query: VaultQueueQuery = {
  chainId: 11155111,
  safe: '0x1111111111111111111111111111111111111111',
  delay: '0x2222222222222222222222222222222222222222',
  fromNonce: 0n,
  headBlock: 100n,
};
const good: VaultQueueResult = {
  ok: true,
  page: {
    queueNonce: 0n,
    txNonce: 0n,
    cooldown: 1n,
    expiration: 1n,
    items: [],
    toNonce: 0n,
    hasMore: false,
  },
};
const limited: VaultQueueResult = { ok: false, reason: 'rate-limited' };

function setup(answers: VaultQueueResult[]) {
  let now = 1_000_000;
  const run = jest.fn<Promise<VaultQueueResult>, [VaultQueueQuery]>();
  for (const answer of answers) run.mockResolvedValueOnce(answer);
  const ask = createQueueCache({ run, nowMs: () => now });
  return {
    ask,
    run,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('createQueueCache', () => {
  it('answers a second ask for the same vault from the last good page', async () => {
    const { ask, run, advance } = setup([good]);
    await ask(query);
    advance(10_000);
    expect(await ask({ ...query, headBlock: 105n })).toBe(good);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('asks again once the page is older than twenty seconds', async () => {
    const { ask, run, advance } = setup([good, good]);
    await ask(query);
    advance(20_001);
    await ask(query);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('keeps vaults and start nonces apart, and treats address case alike', async () => {
    const { ask, run } = setup([good, good, good]);
    await ask(query);
    await ask({ ...query, fromNonce: 3n });
    await ask({ ...query, delay: '0x3333333333333333333333333333333333333333' });
    await ask({ ...query, safe: '0x1111111111111111111111111111111111111111' });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does not cache a failure', async () => {
    const down: VaultQueueResult = { ok: false, reason: 'unavailable' };
    const { ask, run } = setup([down, good]);
    expect(await ask(query)).toEqual(down);
    expect(await ask(query)).toBe(good);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('after a 429 sends nothing for a minute and serves the last good page meanwhile', async () => {
    const { ask, run, advance } = setup([good, limited]);
    await ask(query);
    advance(25_000);
    expect(await ask(query)).toBe(good);
    advance(30_000);
    expect(await ask({ ...query, fromNonce: 9n })).toEqual(limited);
    expect(await ask(query)).toBe(good);
    expect(run).toHaveBeenCalledTimes(2);
    advance(60_001);
    run.mockResolvedValueOnce(good);
    await ask(query);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('reports a 429 with nothing to fall back on as rate-limited, not as a failure', async () => {
    const { ask, run } = setup([limited]);
    expect(await ask(query)).toEqual(limited);
    expect(await ask(query)).toEqual(limited);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('does not serve a page older than five minutes when the server limits the next ask', async () => {
    const { ask, advance } = setup([good, limited]);
    await ask(query);
    advance(301_000);
    expect(await ask(query)).toEqual(limited);
  });
});

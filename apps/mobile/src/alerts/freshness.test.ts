import { createFeedHealth, watcherLag, watcherStatus } from './freshness';

const minute = 60_000;
const chains = [
  { id: 1, blocksPerDay: 7200 },
  { id: 2, blocksPerDay: 43200 },
];

describe('watcherLag', () => {
  it('turns blocks behind into time with the chain block time', () => {
    const lag = watcherLag({
      heads: [{ chainId: 1, blockNumber: 100n }],
      chainHeads: { 1: 110n },
      chains,
    });
    // 12 s blocks.
    expect(lag).toBe(10 * 12_000);
  });

  it('uses the oldest watcher among the chains in use', () => {
    const lag = watcherLag({
      heads: [
        { chainId: 1, blockNumber: 109n },
        { chainId: 2, blockNumber: 1000n },
      ],
      chainHeads: { 1: 110n, 2: 1100n },
      chains,
    });
    // 100 blocks of 2 s is longer than one block of 12 s.
    expect(lag).toBe(200_000);
  });

  it('is zero when the watcher is level or ahead, and null when nothing is known', () => {
    expect(
      watcherLag({ heads: [{ chainId: 1, blockNumber: 120n }], chainHeads: { 1: 110n }, chains }),
    ).toBe(0);
    expect(watcherLag({ heads: [], chainHeads: { 1: 110n }, chains })).toBeNull();
    expect(
      watcherLag({ heads: [{ chainId: 1, blockNumber: 1n }], chainHeads: {}, chains }),
    ).toBeNull();
  });

  it('ignores a chain that is not in use', () => {
    expect(
      watcherLag({
        heads: [{ chainId: 9, blockNumber: 1n }],
        chainHeads: { 9: 999n },
        chains,
      }),
    ).toBeNull();
  });
});

describe('watcherStatus', () => {
  it('is late only past two minutes', () => {
    expect(watcherStatus(null)).toBe('unknown');
    expect(watcherStatus(2 * minute)).toBe('current');
    expect(watcherStatus(2 * minute + 1)).toBe('late');
  });

  it('stays late until the watcher is clearly caught up, so a lag near the line does not flip', () => {
    expect(watcherStatus(2 * minute - 1, 'late')).toBe('late');
    expect(watcherStatus(minute + 1, 'late')).toBe('late');
    expect(watcherStatus(minute, 'late')).toBe('current');
    expect(watcherStatus(minute + 1, 'current')).toBe('current');
  });

  it('keeps the last answer when the chain head could not be read this time', () => {
    expect(watcherStatus(null, 'late')).toBe('late');
    expect(watcherStatus(null, 'current')).toBe('current');
  });
});

describe('createFeedHealth', () => {
  it('reads limited after five minutes of failures and clears on one good fetch', () => {
    const health = createFeedHealth();
    expect(health.status(0)).toBe('ok');
    health.failed(1 * minute);
    expect(health.status(5 * minute)).toBe('ok');
    expect(health.status(6 * minute + 1)).toBe('limited');
    health.succeeded(7 * minute);
    expect(health.status(7 * minute)).toBe('ok');
    expect(health.lastGoodAtMs()).toBe(7 * minute);
  });

  it('counts from the first failure, not the last', () => {
    const health = createFeedHealth();
    health.failed(1 * minute);
    health.failed(5 * minute);
    expect(health.status(6 * minute + 1)).toBe('limited');
  });

  it('says nothing was ever checked before the first good fetch', () => {
    expect(createFeedHealth().lastGoodAtMs()).toBeNull();
  });
});

import type { Flag } from '../api/flags';
import type { SyncOutcome } from '../alerts/cache';
import { handleWake, type WakeDeps } from './wake';

const flag: Flag = {
  id: '1',
  chainId: 1,
  address: '0x52908400098527886E0F7030069857D2E4169EE7',
  kind: 'hacked_list',
  severity: 'red',
  blockNumber: 1n,
  publishedAtMs: 1,
  facts: {},
};

function setup(
  outcomes: SyncOutcome[],
  matches: (flags: readonly Flag[]) => Promise<boolean> = () => Promise.resolve(true),
) {
  const queue = [...outcomes];
  const sleeps: number[] = [];
  const notified: unknown[][] = [];
  const deps: WakeDeps = {
    sync: () => Promise.resolve(queue.shift() ?? { kind: 'failed', reason: 'unavailable' }),
    fresh: () => [flag],
    matches,
    notify: (...args: unknown[]) => {
      notified.push(args);
      return Promise.resolve();
    },
    sleep: (ms) => {
      sleeps.push(ms);
      return Promise.resolve();
    },
  };
  return { deps, sleeps, notified };
}

const good: SyncOutcome = { kind: 'ok', added: 1, restarted: false };

describe('handleWake', () => {
  it('notifies with no arguments on a hit, whatever the push said', async () => {
    const { deps, notified } = setup([good]);
    await handleWake(deps);
    expect(notified).toEqual([[]]);
  });

  it('posts nothing when the feed has nothing for this install', async () => {
    const { deps, notified } = setup([good], () => Promise.resolve(false));
    await handleWake(deps);
    expect(notified).toEqual([]);
  });

  it('posts nothing for a fetch that failed, and tries once more after 30 seconds', async () => {
    const { deps, notified, sleeps } = setup([
      { kind: 'failed', reason: 'unverified' },
      { kind: 'failed', reason: 'unverified' },
    ]);
    await handleWake(deps);
    expect(notified).toEqual([]);
    expect(sleeps).toEqual([30_000]);
  });

  it('notifies when the retry works', async () => {
    const { deps, notified } = setup([{ kind: 'failed', reason: 'offline' }, good]);
    await handleWake(deps);
    expect(notified).toHaveLength(1);
  });

  it('does not match flags it did not just fetch', async () => {
    const matches = jest.fn(() => Promise.resolve(true));
    const { deps, notified } = setup([{ kind: 'ok', added: 0, restarted: false }], matches);
    deps.fresh = () => [];
    await handleWake(deps);
    expect(matches).not.toHaveBeenCalled();
    expect(notified).toEqual([]);
  });
});

import { createStore } from '../store/store';
import { emptyObservation, type FeedObservation } from './feedRecord';
import { HEAD_READ_MS, startProtectionMonitor, type MonitorDeps } from './monitor';
import type { ProtectionStatus } from './status';

const SEPOLIA = 11155111;
const DAY = 86_400_000;

const verified = (at: number): FeedObservation => ({
  verifiedAtMs: at,
  lastAttempt: 'verified',
  watcherHead: [{ chainId: SEPOLIA, blockNumber: 100n }],
  simulation: [{ chainId: SEPOLIA, ok: true }],
});

function setup(change: Partial<MonitorDeps> = {}) {
  let mono = 1_000;
  let wall = 1_700_000_000_000;
  const published: ProtectionStatus[] = [];
  let connectivity: (online: boolean) => void = () => undefined;
  const feed = createStore<FeedObservation>(emptyObservation);
  const watches = createStore<
    readonly { key: string; nextAtMs: number; registeredAtMs?: number; failed?: boolean }[]
  >([]);
  const deps: MonitorDeps = {
    monotonicMs: () => mono,
    wallMs: () => wall,
    connectivity: (listener) => {
      connectivity = listener;
      listener(true);
      return () => undefined;
    },
    feed,
    activeChainIds: () => [SEPOLIA],
    readHead: () => Promise.resolve(100n),
    permission: () => Promise.resolve('granted'),
    pushSchedule: createStore<{ nextAtMs: number | null }>({ nextAtMs: 5 }),
    platform: 'android',
    iosPushAvailable: false,
    integrity: () => Promise.resolve({ device: 'clean', app: 'verified' }),
    watches: () => watches.get(),
    onWatchesChange: (listener) => watches.subscribe(listener),
    publish: (status) => {
      published.push(status);
    },
    ...change,
  };
  const stop = startProtectionMonitor(deps);
  return {
    stop,
    feed,
    watches,
    published,
    last: () => published[published.length - 1],
    advance: (ms: number) => {
      mono += ms;
      wall += ms;
      jest.advanceTimersByTime(ms);
    },
    setOnline: (online: boolean) => {
      connectivity(online);
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve();
};

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('startProtectionMonitor', () => {
  it('publishes nothing while the first reads are outstanding, so the status stays checking', () => {
    const run = setup();
    expect(run.published).toEqual([]);
    run.stop();
  });

  it('stays checking once reads are done but no feed has been attempted', async () => {
    const run = setup();
    await flush();
    expect(run.last()?.level).toBe('checking');
    run.stop();
  });

  it('becomes protected once a feed verifies and every read is in', async () => {
    const run = setup();
    await flush();
    run.feed.set(verified(1_000));
    expect(run.last()?.level).toBe('protected');
    run.stop();
  });

  it('turns limited by itself when time alone makes the feed stale', async () => {
    const run = setup();
    await flush();
    run.feed.set(verified(1_000));
    run.advance(16 * 60_000);
    await flush();
    expect(run.last()?.reasons.map((entry) => entry.reason)).toContain('backend_unreachable');
    run.stop();
  });

  it('says offline at once when the system has no connection, before any read finishes', () => {
    const run = setup();
    run.setOnline(false);
    expect(run.last()?.level).toBe('offline');
    run.stop();
  });

  it('reads the chains again when the connection returns', async () => {
    const readHead = jest.fn(() => Promise.resolve(100n as bigint | null));
    const run = setup({ readHead });
    await flush();
    run.setOnline(false);
    run.setOnline(true);
    await flush();
    expect(readHead).toHaveBeenCalledTimes(2);
    run.stop();
  });

  it('lists chain_unreachable when no endpoint answers and the read throws', async () => {
    const run = setup({ readHead: () => Promise.reject(new Error('down')) });
    await flush();
    run.feed.set(verified(1_000));
    expect(run.last()?.reasons).toContainEqual({ reason: 'chain_unreachable', chainId: SEPOLIA });
    run.stop();
  });

  it('reads heads again every minute', async () => {
    const readHead = jest.fn(() => Promise.resolve(100n as bigint | null));
    const run = setup({ readHead });
    await flush();
    run.advance(HEAD_READ_MS);
    await flush();
    expect(readHead).toHaveBeenCalledTimes(2);
    run.stop();
  });

  it('lists alerts_off when permission is denied, and when there is no notification service', async () => {
    for (const permission of [() => Promise.resolve('settings' as const), null]) {
      const run = setup({ permission });
      await flush();
      run.feed.set(verified(1_000));
      expect(run.last()?.reasons.map((entry) => entry.reason)).toEqual(['alerts_off']);
      run.stop();
    }
  });

  it('treats an undecided permission as not denied on iOS', async () => {
    const run = setup({ platform: 'ios', permission: () => Promise.resolve('ask') });
    await flush();
    run.feed.set(verified(1_000));
    expect(run.last()?.level).toBe('protected');
    expect(run.last()?.notices).toEqual(['ios_wakes_best_effort']);
    run.stop();
  });

  it('lists vault_watch_failed when a registration is 30 days old by the wall clock', async () => {
    const run = setup();
    await flush();
    run.feed.set(verified(1_000));
    run.watches.set([{ key: 'k', nextAtMs: 0, registeredAtMs: 1_700_000_000_000 - 30 * DAY }]);
    expect(run.last()?.reasons.map((entry) => entry.reason)).toEqual(['vault_watch_failed']);
    run.watches.set([{ key: 'k', nextAtMs: 0, registeredAtMs: 1_700_000_000_000 - DAY }]);
    expect(run.last()?.level).toBe('protected');
    run.stop();
  });

  it('lists device_modified for a tampered app', async () => {
    const run = setup({ integrity: () => Promise.resolve({ device: 'clean', app: 'tampered' }) });
    await flush();
    run.feed.set(verified(1_000));
    expect(run.last()?.reasons.map((entry) => entry.reason)).toEqual(['device_modified']);
    run.stop();
  });

  it('does not blame the device when the integrity check cannot run', async () => {
    const run = setup({ integrity: () => Promise.reject(new Error('no signer')) });
    await flush();
    run.feed.set(verified(1_000));
    expect(run.last()?.level).toBe('protected');
    run.stop();
  });

  it('stops publishing after stop', async () => {
    const run = setup();
    await flush();
    run.stop();
    const count = run.published.length;
    run.feed.set(verified(1_000));
    run.advance(60_000);
    expect(run.published).toHaveLength(count);
  });
});

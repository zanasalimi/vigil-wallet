import {
  CHAIN_READ_FRESH_MS,
  FEED_FRESH_MS,
  VAULT_WATCH_MAX_AGE_MS,
  WATCHER_MAX_LAG_SECS,
  checkingStatus,
  protectionStatus,
  type ProtectionInputs,
  type ProtectionReason,
} from './status';

const NOW = 10_000_000;
const SEPOLIA = 11155111;
const ARBITRUM = 42161;

function inputs(change: Partial<ProtectionInputs> = {}): ProtectionInputs {
  return {
    monotonicMs: NOW,
    online: true,
    integrity: { device: 'clean', app: 'verified' },
    feed: {
      verifiedAtMs: NOW - 1000,
      lastAttempt: 'verified',
      watcherHead: [{ chainId: SEPOLIA, blockNumber: 1000n }],
      simulation: [{ chainId: SEPOLIA, ok: true }],
    },
    chainHeads: [{ chainId: SEPOLIA, blockNumber: 1000n, readAtMs: NOW - 1000 }],
    activeChainIds: [SEPOLIA],
    push: { permission: 'granted', registered: true, platform: 'android', iosPushAvailable: false },
    vaultWatch: [],
    ...change,
  };
}

const reasonsOf = (value: ProtectionInputs) =>
  protectionStatus(value).reasons.map((entry) => entry.reason);

describe('protectionStatus levels', () => {
  it('is protected when every input is healthy', () => {
    expect(protectionStatus(inputs())).toEqual({
      level: 'protected',
      reasons: [],
      notices: [],
      checkedAtMs: NOW,
    });
  });

  it('starts as checking, never protected, before anything has verified', () => {
    const start = inputs({
      feed: { verifiedAtMs: null, lastAttempt: null, watcherHead: [], simulation: [] },
      chainHeads: [],
    });
    expect(protectionStatus(start)).toEqual(checkingStatus);
    expect(checkingStatus.level).toBe('checking');
    expect(checkingStatus.checkedAtMs).toBeNull();
  });

  it('is offline when the system reports no connection, even before the first feed', () => {
    const status = protectionStatus(
      inputs({
        online: false,
        feed: { verifiedAtMs: null, lastAttempt: null, watcherHead: [], simulation: [] },
      }),
    );
    expect(status.level).toBe('offline');
    expect(status.reasons.map((entry) => entry.reason)).toContain('no_network');
  });

  it('is offline when the feed is unreachable and every chain read failed', () => {
    const status = protectionStatus(
      inputs({
        feed: { verifiedAtMs: null, lastAttempt: 'unreachable', watcherHead: [], simulation: [] },
        chainHeads: [{ chainId: SEPOLIA, blockNumber: null, readAtMs: NOW }],
      }),
    );
    expect(status.level).toBe('offline');
  });

  it('is limited, not offline, when the feed is unreachable but a chain still answers', () => {
    const status = protectionStatus(
      inputs({
        feed: { verifiedAtMs: null, lastAttempt: 'unreachable', watcherHead: [], simulation: [] },
      }),
    );
    expect(status.level).toBe('limited');
    expect(status.reasons.map((entry) => entry.reason)).toEqual(['backend_unreachable']);
  });

  it('is never offline for failed reads alone', () => {
    const status = protectionStatus(
      inputs({ chainHeads: [{ chainId: SEPOLIA, blockNumber: null, readAtMs: NOW }] }),
    );
    expect(status.level).toBe('limited');
  });
});

describe('protectionStatus reasons', () => {
  it('lists backend_unreachable once the verified feed is older than FEED_FRESH_MS', () => {
    const edge = inputs({ feed: { ...inputs().feed, verifiedAtMs: NOW - FEED_FRESH_MS } });
    expect(reasonsOf(edge)).toEqual([]);
    const past = inputs({ feed: { ...inputs().feed, verifiedAtMs: NOW - FEED_FRESH_MS - 1 } });
    expect(reasonsOf(past)).toEqual(['backend_unreachable']);
  });

  it('lists backend_unverified when the last feed failed its checks', () => {
    const value = inputs({ feed: { ...inputs().feed, lastAttempt: 'unverified' } });
    expect(reasonsOf(value)).toEqual(['backend_unverified']);
  });

  it('never yields protected for a forged feed, whatever the stale contents say', () => {
    const forged = inputs({
      feed: {
        verifiedAtMs: null,
        lastAttempt: 'unverified',
        watcherHead: [{ chainId: SEPOLIA, blockNumber: 1000n }],
        simulation: [{ chainId: SEPOLIA, ok: true }],
      },
    });
    const status = protectionStatus(forged);
    expect(status.level).toBe('limited');
    expect(status.reasons.map((entry) => entry.reason)).toContain('backend_unverified');
  });

  it('ignores the contents of a feed that was never verified', () => {
    const forged = inputs({
      feed: {
        verifiedAtMs: null,
        lastAttempt: 'unverified',
        watcherHead: [],
        simulation: [],
      },
    });
    expect(reasonsOf(forged)).toEqual(['backend_unverified']);
  });

  it('lists watcher_behind per chain past the lag limit, using the chain block time', () => {
    // Sepolia: 12 s a block, so 25 blocks is 300 s (allowed) and 26 is over.
    const limit = BigInt(WATCHER_MAX_LAG_SECS / 12);
    const at = (lag: bigint) =>
      inputs({
        chainHeads: [{ chainId: SEPOLIA, blockNumber: 1000n + lag, readAtMs: NOW }],
      });
    expect(reasonsOf(at(limit))).toEqual([]);
    expect(protectionStatus(at(limit + 1n)).reasons).toEqual([
      { reason: 'watcher_behind', chainId: SEPOLIA },
    ]);
  });

  it('uses a one second block time for Arbitrum', () => {
    const feed = {
      ...inputs().feed,
      watcherHead: [{ chainId: ARBITRUM, blockNumber: 5000n }],
      simulation: [{ chainId: ARBITRUM, ok: true }],
    };
    const at = (lag: bigint) =>
      inputs({
        feed,
        activeChainIds: [ARBITRUM],
        chainHeads: [{ chainId: ARBITRUM, blockNumber: 5000n + lag, readAtMs: NOW }],
      });
    expect(reasonsOf(at(300n))).toEqual([]);
    expect(reasonsOf(at(301n))).toEqual(['watcher_behind']);
  });

  it('treats a watcher head ahead of the app as no lag', () => {
    const value = inputs({
      chainHeads: [{ chainId: SEPOLIA, blockNumber: 900n, readAtMs: NOW }],
    });
    expect(reasonsOf(value)).toEqual([]);
  });

  it('lists watcher_behind when the feed has no head for an active chain', () => {
    const value = inputs({ feed: { ...inputs().feed, watcherHead: [] } });
    expect(reasonsOf(value)).toEqual(['watcher_behind']);
  });

  it('lists simulation_unavailable per chain when the probe is false or missing', () => {
    const down = inputs({
      feed: { ...inputs().feed, simulation: [{ chainId: SEPOLIA, ok: false }] },
    });
    expect(protectionStatus(down).reasons).toEqual([
      { reason: 'simulation_unavailable', chainId: SEPOLIA },
    ]);
    const missing = inputs({ feed: { ...inputs().feed, simulation: [] } });
    expect(reasonsOf(missing)).toEqual(['simulation_unavailable']);
  });

  it('lists chain_unreachable when the read failed, is missing or is older than CHAIN_READ_FRESH_MS', () => {
    const failed = inputs({
      chainHeads: [{ chainId: SEPOLIA, blockNumber: null, readAtMs: NOW }],
    });
    expect(protectionStatus(failed).reasons).toEqual([
      { reason: 'chain_unreachable', chainId: SEPOLIA },
    ]);
    expect(reasonsOf(inputs({ chainHeads: [] }))).toEqual(['chain_unreachable']);
    const edge = inputs({
      chainHeads: [{ chainId: SEPOLIA, blockNumber: 1000n, readAtMs: NOW - CHAIN_READ_FRESH_MS }],
    });
    expect(reasonsOf(edge)).toEqual([]);
    const old = inputs({
      chainHeads: [
        { chainId: SEPOLIA, blockNumber: 1000n, readAtMs: NOW - CHAIN_READ_FRESH_MS - 1 },
      ],
    });
    expect(reasonsOf(old)).toEqual(['chain_unreachable']);
  });

  it('does not judge the watcher on a chain whose head could not be read', () => {
    const value = inputs({
      chainHeads: [{ chainId: SEPOLIA, blockNumber: null, readAtMs: NOW }],
      feed: { ...inputs().feed, watcherHead: [] },
    });
    expect(reasonsOf(value)).toEqual(['chain_unreachable']);
  });

  it('lists device_modified for a compromised device or a tampered app only', () => {
    expect(reasonsOf(inputs({ integrity: { device: 'compromised', app: 'verified' } }))).toEqual([
      'device_modified',
    ]);
    expect(reasonsOf(inputs({ integrity: { device: 'clean', app: 'tampered' } }))).toEqual([
      'device_modified',
    ]);
    for (const app of ['unverified_build', 'not_checked', 'unknown'] as const) {
      expect(reasonsOf(inputs({ integrity: { device: 'unknown', app } }))).toEqual([]);
    }
  });

  describe('integrity_unchecked in a release build', () => {
    const devFlag = globalThis as unknown as { __DEV__: boolean };
    const original = devFlag.__DEV__;
    beforeEach(() => {
      devFlag.__DEV__ = false;
    });
    afterEach(() => {
      devFlag.__DEV__ = original;
    });

    it('limits protection when the device or the app could not be checked', () => {
      const unchecked = [
        { device: 'unknown', app: 'verified' },
        { device: 'clean', app: 'unverified_build' },
        { device: 'clean', app: 'not_checked' },
        { device: 'clean', app: 'unknown' },
        { device: 'unknown', app: 'unknown' },
      ] as const;
      for (const integrity of unchecked) {
        const status = protectionStatus(inputs({ integrity }));
        expect(status.level).toBe('limited');
        expect(reasonsOf(inputs({ integrity }))).toEqual(['integrity_unchecked']);
      }
    });

    it('stays protected when both checks passed, and a modified phone keeps its own reason', () => {
      expect(protectionStatus(inputs()).level).toBe('protected');
      expect(
        reasonsOf(inputs({ integrity: { device: 'compromised', app: 'not_checked' } })),
      ).toEqual(['device_modified']);
    });
  });

  it('does not count unchecked integrity in a development build', () => {
    expect(__DEV__).toBe(true);
    expect(
      protectionStatus(inputs({ integrity: { device: 'unknown', app: 'not_checked' } })).level,
    ).toBe('protected');
  });

  it('lists vault_watch_failed for a failed slot or one older than 30 days', () => {
    const key = '84532|0xabc';
    expect(reasonsOf(inputs({ vaultWatch: [{ key, nextAtMs: 0, failed: true }] }))).toEqual([
      'vault_watch_failed',
    ]);
    const age = (ms: number) =>
      inputs({ vaultWatch: [{ key, nextAtMs: 0, registeredAtMs: NOW - ms }] });
    expect(reasonsOf(age(VAULT_WATCH_MAX_AGE_MS - 1))).toEqual([]);
    expect(reasonsOf(age(VAULT_WATCH_MAX_AGE_MS))).toEqual(['vault_watch_failed']);
    expect(reasonsOf(inputs({ vaultWatch: [{ key, nextAtMs: 0 }] }))).toEqual([]);
  });

  describe('alerts_off', () => {
    it('is listed on both platforms when permission is denied', () => {
      for (const platform of ['ios', 'android'] as const) {
        const value = inputs({
          push: { permission: 'denied', registered: true, platform, iosPushAvailable: true },
        });
        expect(reasonsOf(value)).toEqual(['alerts_off']);
      }
    });

    it('says push is unregistered, not off, on Android when allowed but no token', () => {
      const value = inputs({
        push: {
          permission: 'granted',
          registered: false,
          platform: 'android',
          iosPushAvailable: false,
        },
      });
      expect(reasonsOf(value)).toEqual(['push_unregistered']);
    });

    it('is listed on Android when permission is not given yet and push is not registered', () => {
      const value = inputs({
        push: {
          permission: 'undetermined',
          registered: false,
          platform: 'android',
          iosPushAvailable: false,
        },
      });
      expect(reasonsOf(value)).toEqual(['alerts_off']);
    });

    it('ignores push registration on iOS', () => {
      const value = inputs({
        push: { permission: 'granted', registered: false, platform: 'ios', iosPushAvailable: true },
      });
      expect(reasonsOf(value)).toEqual([]);
    });
  });
});

describe('protectionStatus notices and order', () => {
  it('adds the iOS notice without changing the level while push is unavailable', () => {
    const status = protectionStatus(
      inputs({
        push: {
          permission: 'granted',
          registered: false,
          platform: 'ios',
          iosPushAvailable: false,
        },
      }),
    );
    expect(status.level).toBe('protected');
    expect(status.notices).toEqual(['ios_wakes_best_effort']);
  });

  it('adds no notice on Android or once iOS push is available', () => {
    expect(protectionStatus(inputs()).notices).toEqual([]);
    const ios = inputs({
      push: { permission: 'granted', registered: false, platform: 'ios', iosPushAvailable: true },
    });
    expect(protectionStatus(ios).notices).toEqual([]);
  });

  it('lists the most severe reason first and every reason that holds', () => {
    const all = protectionStatus(
      inputs({
        integrity: { device: 'compromised', app: 'verified' },
        push: {
          permission: 'denied',
          registered: false,
          platform: 'android',
          iosPushAvailable: false,
        },
        vaultWatch: [{ key: 'k', nextAtMs: 0, failed: true }],
        feed: { ...inputs().feed, simulation: [{ chainId: SEPOLIA, ok: false }] },
      }),
    );
    const order: ProtectionReason[] = all.reasons.map((entry) => entry.reason);
    expect(order).toEqual([
      'device_modified',
      'simulation_unavailable',
      'vault_watch_failed',
      'alerts_off',
    ]);
  });

  it('does not change the inputs it was given', () => {
    const value = inputs();
    const before = JSON.stringify(value, (_k, v: unknown) =>
      typeof v === 'bigint' ? String(v) : v,
    );
    protectionStatus(value);
    const after = JSON.stringify(value, (_k, v: unknown) =>
      typeof v === 'bigint' ? String(v) : v,
    );
    expect(after).toBe(before);
  });
});

import { countdownSeconds, itemStatus, itemTimes, nextExecutable } from './status';
import type { DelayState } from './types';

const state = (headTimestamp: bigint, overrides: Partial<DelayState> = {}): DelayState => ({
  txNonce: 5n,
  queueNonce: 8n,
  cooldown: 172_800n,
  expiration: 604_800n,
  headTimestamp,
  ...overrides,
});
const queuedAt = 1_000_000n;

describe('item times', () => {
  it('unlocks one cooldown after it was queued and expires one expiry after that', () => {
    expect(itemTimes(queuedAt, state(0n))).toEqual({
      unlocksAt: 1_172_800n,
      expiresAt: 1_777_600n,
    });
  });

  it('never expires when the module has no expiry', () => {
    expect(itemTimes(queuedAt, state(0n, { expiration: 0n })).expiresAt).toBeNull();
  });
});

describe('item status', () => {
  it('is cooling until the unlock time, counted on the chain clock', () => {
    expect(itemStatus(queuedAt, state(1_172_799n))).toBe('cooling');
  });

  it('is ready from the unlock time up to and including the expiry time', () => {
    expect(itemStatus(queuedAt, state(1_172_800n))).toBe('ready');
    expect(itemStatus(queuedAt, state(1_777_600n))).toBe('ready');
  });

  it('is expired after the expiry time', () => {
    expect(itemStatus(queuedAt, state(1_777_601n))).toBe('expired');
  });

  it('stays ready for ever when the module has no expiry', () => {
    expect(itemStatus(queuedAt, state(9_999_999_999n, { expiration: 0n }))).toBe('ready');
  });
});

describe('countdown', () => {
  it('counts whole seconds to the unlock time and stops at zero', () => {
    expect(countdownSeconds(1_172_800n, 1_172_000n)).toBe(800);
    expect(countdownSeconds(1_172_800n, 1_172_800n)).toBe(0);
    expect(countdownSeconds(1_172_800n, 2_000_000n)).toBe(0);
  });
});

describe('next executable item', () => {
  it('is the head only, and only once it is ready', () => {
    expect(nextExecutable(5n, 5n, 'ready')).toBe(true);
    expect(nextExecutable(6n, 5n, 'ready')).toBe(false);
    expect(nextExecutable(5n, 5n, 'cooling')).toBe(false);
    expect(nextExecutable(5n, 5n, 'expired')).toBe(false);
  });
});

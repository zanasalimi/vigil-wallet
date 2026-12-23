import type { FlagsResult } from '../api/flags';
import { createFeedRecord } from './feedRecord';

const good: FlagsResult = {
  ok: true,
  flags: [],
  pages: [],
  next: '1',
  watcherHead: [{ chainId: 1, blockNumber: 5n }],
  simulation: [{ chainId: 1, ok: true }],
  restarted: false,
  complete: true,
};

describe('createFeedRecord', () => {
  it('starts with nothing observed', () => {
    const record = createFeedRecord(() => 0);
    expect(record.observation.get()).toEqual({
      verifiedAtMs: null,
      lastAttempt: null,
      watcherHead: [],
      simulation: [],
    });
  });

  it('notes a verified feed with its time and contents, and returns the result untouched', async () => {
    const record = createFeedRecord(() => 42);
    const result = await record.observe(() => Promise.resolve(good))(undefined);
    expect(result).toBe(good);
    expect(record.observation.get()).toEqual({
      verifiedAtMs: 42,
      lastAttempt: 'verified',
      watcherHead: [{ chainId: 1, blockNumber: 5n }],
      simulation: [{ chainId: 1, ok: true }],
    });
  });

  it('marks a feed that failed verification and keeps the earlier verified contents', async () => {
    const record = createFeedRecord(() => 7);
    await record.observe(() => Promise.resolve(good))(undefined);
    await record.observe(() => Promise.resolve({ ok: false, reason: 'unverified' }))(undefined);
    expect(record.observation.get()).toMatchObject({ verifiedAtMs: 7, lastAttempt: 'unverified' });
    expect(record.observation.get().simulation).toHaveLength(1);
  });

  it.each(['offline', 'timeout', 'rate-limited', 'unavailable', 'rejected'] as const)(
    'marks %s as unreachable',
    async (reason) => {
      const record = createFeedRecord(() => 1);
      await record.observe(() => Promise.resolve({ ok: false, reason }))(undefined);
      expect(record.observation.get().lastAttempt).toBe('unreachable');
    },
  );

  it('treats a fetch that throws as unreachable', async () => {
    const record = createFeedRecord(() => 1);
    const result = await record.observe(() => Promise.reject(new Error('down')))(undefined);
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    expect(record.observation.get().lastAttempt).toBe('unreachable');
  });
});

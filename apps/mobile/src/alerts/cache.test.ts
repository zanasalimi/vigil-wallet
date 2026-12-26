import type { Flag } from '../api/flags';
import { createStore } from '../store/store';
import {
  decodeInstallFlags,
  emptyInstallFlags,
  encodeInstallFlags,
  hydrateInstallFlags,
  maxCachedFlags,
  maxCachedVaultFlags,
  mergeFlags,
  notifyClassOf,
  syncFlags,
  type InstallFlags,
  type InstallStorage,
} from './cache';

function flag(id: number, overrides: Partial<Flag> = {}): Flag {
  return {
    id: String(id),
    chainId: 1,
    address: '0x52908400098527886E0F7030069857D2E4169EE7',
    kind: 'hacked_list',
    severity: 'red',
    blockNumber: BigInt(id) * 10n,
    publishedAtMs: id,
    facts: { reference: 'list-1' },
    ...overrides,
  };
}

describe('mergeFlags', () => {
  it('adds new flags in id order and drops repeats', () => {
    const first = mergeFlags(emptyInstallFlags, [flag(2), flag(1)], '2');
    const second = mergeFlags(first, [flag(2), flag(3)], '3');
    expect(second.flags.map((item) => item.id)).toEqual(['1', '2', '3']);
    expect(second.cursor).toBe('3');
  });

  it('keeps the 500 newest and remembers what it let go', () => {
    const many = Array.from({ length: maxCachedFlags + 3 }, (_unused, index) => flag(index + 1));
    const merged = mergeFlags(emptyInstallFlags, many, '503');
    expect(merged.flags).toHaveLength(maxCachedFlags);
    expect(merged.flags[0]?.id).toBe('4');
    expect(merged.droppedThrough).toBe(3n);
  });

  describe('vault flags', () => {
    const victim = '0x52908400098527886E0F7030069857D2E4169EE7';
    const noisy = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    const queued = (id: number, address: string): Flag =>
      flag(id, {
        address: address as Flag['address'],
        kind: 'vault_tx_queued',
        facts: { queue_nonce: String(id) },
      });

    it('are not pushed out by other flags', () => {
      const first = mergeFlags(emptyInstallFlags, [queued(1, victim)], '1');
      const many = Array.from({ length: maxCachedFlags + 50 }, (_unused, index) => flag(index + 2));
      const merged = mergeFlags(first, many, '600');
      expect(merged.flags.some((item) => item.id === '1')).toBe(true);
    });

    it('keep one address from crowding out another when the room runs out', () => {
      const flood = Array.from({ length: maxCachedVaultFlags + 100 }, (_unused, index) =>
        queued(index + 2, noisy),
      );
      const merged = mergeFlags(emptyInstallFlags, [queued(1, victim), ...flood], '700');
      const vaultFlags = merged.flags.filter((item) => item.kind === 'vault_tx_queued');
      expect(vaultFlags.length).toBeLessThanOrEqual(maxCachedVaultFlags);
      expect(vaultFlags.some((item) => item.id === '1')).toBe(true);
      // The cache let go of flags a persona may not have seen, so the gap is recorded.
      expect(merged.droppedThrough).toBeGreaterThan(0n);
    });

    it('stay within the room when every address is different', () => {
      const spread = Array.from({ length: maxCachedVaultFlags + 20 }, (_unused, index) =>
        queued(index + 1, `0x${(index + 1).toString(16).padStart(40, '0')}`),
      );
      const merged = mergeFlags(emptyInstallFlags, spread, '600');
      expect(merged.flags).toHaveLength(maxCachedVaultFlags);
      expect(merged.flags[0]?.id).toBe('21');
    });
  });
});

describe('storage form', () => {
  it('round trips a cache', () => {
    const state = mergeFlags(emptyInstallFlags, [flag(1), flag(2)], '2');
    const withHeads: InstallFlags = {
      ...state,
      watcherHead: [{ chainId: 1, blockNumber: 99n }],
    };
    expect(decodeInstallFlags(encodeInstallFlags(withHeads))).toEqual(withHeads);
  });

  it('round trips the notification choices and defaults a file that has none to on', () => {
    const off: InstallFlags = { ...emptyInstallFlags, notify: { hack: false, activity: true } };
    expect(decodeInstallFlags(encodeInstallFlags(off)).notify).toEqual({
      hack: false,
      activity: true,
    });
    const old = '{"v":1,"cursor":null,"dropped":"0","heads":[],"flags":[]}';
    expect(decodeInstallFlags(old).notify).toEqual({ hack: true, activity: true });
  });

  it('sorts a kind into hack or activity, and keeps the choices through a merge', () => {
    expect(notifyClassOf('proxy_upgrade')).toBe('hack');
    expect(notifyClassOf('vault_tx_queued')).toBe('activity');
    const off: InstallFlags = { ...emptyInstallFlags, notify: { hack: false, activity: false } };
    expect(mergeFlags(off, [flag(1)], '1').notify).toEqual({ hack: false, activity: false });
  });

  it.each([['not json'], ['{"v":2}'], ['{"v":1,"flags":"x"}'], ['']])(
    'reads %p as an empty cache, since the feed can be fetched again',
    (text) => {
      expect(decodeInstallFlags(text)).toEqual(emptyInstallFlags);
    },
  );
});

function setup(results: unknown[]) {
  const state = createStore<InstallFlags>(emptyInstallFlags);
  const saved: string[] = [];
  const storage: InstallStorage = {
    load: () => Promise.resolve(null),
    save: (text) => {
      saved.push(text);
      return Promise.resolve();
    },
  };
  const queue = [...results];
  const sinces: (string | undefined)[] = [];
  const fetch = (since: string | undefined) => {
    sinces.push(since);
    return Promise.resolve(queue.shift() as never);
  };
  return { state, saved, storage, fetch, sinces };
}

describe('syncFlags', () => {
  it('fetches from the install cursor, caches the flags and saves', async () => {
    const parts = setup([
      { ok: true, flags: [flag(1)], next: '1', watcherHead: [], restarted: false, complete: true },
      { ok: true, flags: [flag(2)], next: '2', watcherHead: [], restarted: false, complete: true },
    ]);
    const deps = { fetch: parts.fetch, state: parts.state, storage: parts.storage };
    expect(await syncFlags(deps)).toEqual({
      kind: 'ok',
      added: 1,
      restarted: false,
    });
    expect(await syncFlags(deps)).toEqual({
      kind: 'ok',
      added: 1,
      restarted: false,
    });
    expect(parts.sinces).toEqual([undefined, '1']);
    expect(parts.state.get().flags.map((item) => item.id)).toEqual(['1', '2']);
    expect(parts.saved).toHaveLength(2);
  });

  it('goes on fetching a feed longer than one fetch before it answers, saving each part', async () => {
    const parts = setup([
      { ok: true, flags: [flag(1)], next: '1', watcherHead: [], restarted: false, complete: false },
      { ok: true, flags: [flag(2)], next: '2', watcherHead: [], restarted: false, complete: true },
    ]);
    const deps = { fetch: parts.fetch, state: parts.state, storage: parts.storage };
    expect(await syncFlags(deps)).toEqual({
      kind: 'ok',
      added: 2,
      restarted: false,
    });
    expect(parts.sinces).toEqual([undefined, '1']);
    expect(parts.saved).toHaveLength(2);
  });

  it('keeps the parts it has when a later part fails, so the next sync goes on from there', async () => {
    const parts = setup([
      { ok: true, flags: [flag(1)], next: '1', watcherHead: [], restarted: false, complete: false },
      { ok: false, reason: 'unavailable' },
    ]);
    const deps = { fetch: parts.fetch, state: parts.state, storage: parts.storage };
    expect(await syncFlags(deps)).toEqual({ kind: 'failed', reason: 'unavailable' });
    expect(parts.state.get().cursor).toBe('1');
  });

  it('shares one request between callers that arrive together', async () => {
    const parts = setup([
      { ok: true, flags: [], next: '0', watcherHead: [], restarted: false, complete: true },
    ]);
    const deps = { fetch: parts.fetch, state: parts.state, storage: parts.storage };
    const [a, b] = await Promise.all([syncFlags(deps), syncFlags(deps)]);
    expect(a).toEqual(b);
    expect(parts.sinces).toHaveLength(1);
  });

  it('keeps the cache and reports the reason when the feed fails', async () => {
    const parts = setup([{ ok: false, reason: 'unverified' }]);
    const before = parts.state.get();
    const result = await syncFlags({
      fetch: parts.fetch,
      state: parts.state,
      storage: parts.storage,
    });
    expect(result).toEqual({ kind: 'failed', reason: 'unverified' });
    expect(parts.state.get()).toBe(before);
    expect(parts.saved).toEqual([]);
  });

  it('notes that older flags were lost when the feed starts over', async () => {
    const parts = setup([
      {
        ok: true,
        flags: [flag(40)],
        next: '40',
        watcherHead: [],
        restarted: false,
        complete: true,
      },
      { ok: true, flags: [flag(90)], next: '90', watcherHead: [], restarted: true, complete: true },
    ]);
    const deps = { fetch: parts.fetch, state: parts.state, storage: parts.storage };
    await syncFlags(deps);
    const result = await syncFlags(deps);
    expect(result).toMatchObject({ kind: 'ok', restarted: true });
    expect(parts.state.get().droppedThrough).toBe(40n);
  });

  it('works without any storage', async () => {
    const parts = setup([
      { ok: true, flags: [flag(1)], next: '1', watcherHead: [], restarted: false, complete: true },
    ]);
    const result = await syncFlags({ fetch: parts.fetch, state: parts.state, storage: null });
    expect(result.kind).toBe('ok');
  });
});

describe('hydrateInstallFlags', () => {
  const stored = encodeInstallFlags(mergeFlags(emptyInstallFlags, [flag(1), flag(2)], '2'));
  const storageOf = (text: string | null): InstallStorage => ({
    load: () => Promise.resolve(text),
    save: () => Promise.resolve(),
  });

  it('loads what the install saved, so the foreground continues from the wake cursor', async () => {
    const state = createStore<InstallFlags>(emptyInstallFlags);
    await hydrateInstallFlags(state, storageOf(stored));
    expect(state.get().cursor).toBe('2');
    expect(state.get().flags.map((item) => item.id)).toEqual(['1', '2']);
  });

  it('reads the storage once per store', async () => {
    const state = createStore<InstallFlags>(emptyInstallFlags);
    const load = jest.fn(() => Promise.resolve(stored));
    await hydrateInstallFlags(state, { load, save: () => Promise.resolve() });
    await hydrateInstallFlags(state, { load, save: () => Promise.resolve() });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps an empty cache when nothing was saved, the saved text is unreadable or storage fails', async () => {
    for (const storage of [
      storageOf(null),
      storageOf('not json'),
      { load: () => Promise.reject(new Error('locked')), save: () => Promise.resolve() },
      null,
    ]) {
      const state = createStore<InstallFlags>(emptyInstallFlags);
      await hydrateInstallFlags(state, storage);
      expect(state.get()).toEqual(emptyInstallFlags);
    }
  });

  it('does not replace a cache that a fetch has already filled', async () => {
    const state = createStore<InstallFlags>(mergeFlags(emptyInstallFlags, [flag(9)], '9'));
    await hydrateInstallFlags(state, storageOf(stored));
    expect(state.get().cursor).toBe('9');
  });
});

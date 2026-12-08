import type { Flag } from '../api/flags';
import { createStore } from '../store/store';
import {
  decodeInstallFlags,
  emptyInstallFlags,
  encodeInstallFlags,
  hydrateInstallFlags,
  maxCachedFlags,
  mergeFlags,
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
      { ok: true, flags: [flag(1)], next: '1', watcherHead: [], restarted: false },
      { ok: true, flags: [flag(2)], next: '2', watcherHead: [], restarted: false },
    ]);
    const deps = { fetch: parts.fetch, state: parts.state, storage: parts.storage };
    expect(await syncFlags(deps)).toEqual({ kind: 'ok', added: 1, restarted: false });
    expect(await syncFlags(deps)).toEqual({ kind: 'ok', added: 1, restarted: false });
    expect(parts.sinces).toEqual([undefined, '1']);
    expect(parts.state.get().flags.map((item) => item.id)).toEqual(['1', '2']);
    expect(parts.saved).toHaveLength(2);
  });

  it('shares one request between callers that arrive together', async () => {
    const parts = setup([{ ok: true, flags: [], next: '0', watcherHead: [], restarted: false }]);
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
      { ok: true, flags: [flag(40)], next: '40', watcherHead: [], restarted: false },
      { ok: true, flags: [flag(90)], next: '90', watcherHead: [], restarted: true },
    ]);
    const deps = { fetch: parts.fetch, state: parts.state, storage: parts.storage };
    await syncFlags(deps);
    const result = await syncFlags(deps);
    expect(result).toMatchObject({ kind: 'ok', restarted: true });
    expect(parts.state.get().droppedThrough).toBe(40n);
  });

  it('works without any storage', async () => {
    const parts = setup([
      { ok: true, flags: [flag(1)], next: '1', watcherHead: [], restarted: false },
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

import type { FeedEnvelope, Flag, FlagsResult } from '../api/flags';
import { encodeInstallFlags, emptyInstallFlags, type InstallFlags } from '../alerts/cache';
import { createWakeDeps, type WakeSources } from './wakeDeps';

function flag(id: string): Flag {
  return {
    id,
    chainId: 1,
    address: '0x52908400098527886E0F7030069857D2E4169EE7',
    kind: 'hacked_list',
    severity: 'red',
    blockNumber: 1n,
    publishedAtMs: 1,
    facts: {},
  };
}

function sources(stored: InstallFlags | null, feed: FlagsResult) {
  const saved: string[] = [];
  const since: (string | undefined)[] = [];
  const matched: (readonly FeedEnvelope[])[] = [];
  const shown: number[] = [];
  const value: WakeSources = {
    fetch: (cursor) => {
      since.push(cursor);
      return Promise.resolve(feed);
    },
    storage: {
      load: () => Promise.resolve(stored === null ? null : encodeInstallFlags(stored)),
      save: (text) => {
        saved.push(text);
        return Promise.resolve();
      },
    },
    matcher: (pages) => {
      matched.push(pages);
      return Promise.resolve(true);
    },
    notifications: {
      showAlertNotification: () => {
        shown.push(1);
        return Promise.resolve();
      },
    },
  };
  return { value, saved, since, matched, shown };
}

const envelope: FeedEnvelope = { envelope: new Uint8Array([1]), requestHash: new Uint8Array([2]) };

const page = (flags: Flag[]): FlagsResult => ({
  ok: true,
  flags,
  pages: [envelope],
  next: '9',
  watcherHead: [],
  simulation: [],
  restarted: false,
  complete: true,
});

describe('createWakeDeps', () => {
  it('fetches from the install cursor, saves the cache and offers only the new flags', async () => {
    const known = { ...emptyInstallFlags, cursor: '1', flags: [flag('1')] };
    const { value, saved, since, matched } = sources(known, page([flag('1'), flag('2')]));
    const deps = await createWakeDeps(value);
    await expect(deps.sync()).resolves.toMatchObject({ kind: 'ok' });
    expect(since).toEqual(['1']);
    expect(saved).toHaveLength(1);
    expect(deps.fresh().map((item) => item.id)).toEqual(['2']);
    await deps.matches();
    expect(matched).toEqual([[envelope]]);
  });

  it('checks the pages of the last good fetch, not those of an earlier one', async () => {
    const { value, matched } = sources(
      { ...emptyInstallFlags, cursor: '1' },
      { ok: false, reason: 'offline' },
    );
    const deps = await createWakeDeps(value);
    await deps.sync();
    await deps.matches();
    expect(matched).toEqual([[]]);
  });

  it('caches the first feed but offers nothing before the app has ever synced', async () => {
    const { value, saved } = sources(null, page([flag('1')]));
    const deps = await createWakeDeps(value);
    await deps.sync();
    expect(saved).toHaveLength(1);
    expect(deps.fresh()).toEqual([]);
  });

  it('passes a failed fetch through and saves nothing', async () => {
    const { value, saved } = sources(emptyInstallFlags, { ok: false, reason: 'offline' });
    const deps = await createWakeDeps(value);
    await expect(deps.sync()).resolves.toEqual({ kind: 'failed', reason: 'offline' });
    expect(saved).toEqual([]);
  });

  it('notifies through the fixed notification and takes no arguments', async () => {
    const { value, shown } = sources(null, page([]));
    const deps = await createWakeDeps(value);
    await deps.notify();
    expect(shown).toEqual([1]);
    expect(deps.notify.length).toBe(0);
  });
});

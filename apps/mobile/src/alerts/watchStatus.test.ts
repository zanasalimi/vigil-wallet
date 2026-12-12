import type { VaultWatchState } from './types';
import { watchStatus } from './watchStatus';

const day = 86_400_000;
const safe = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' as const;
const delay = '0x1111111111111111111111111111111111111111' as const;
const vault = { chainId: 84532, safe, delay };
const unregistered: VaultWatchState = { key: `84532|${safe.toLowerCase()}`, nextAtMs: 0 };
const entry: VaultWatchState = { ...unregistered, registeredAtMs: 100 * day };

describe('watchStatus', () => {
  it('says nothing for an install with no vault', () => {
    expect(watchStatus([], [], 5 * day)).toBeNull();
  });

  it('says nothing before the first registration has been tried', () => {
    expect(watchStatus([vault], [], 5 * day)).toBeNull();
  });

  it('reports a registration that is live and how old it is in whole days', () => {
    expect(watchStatus([vault], [entry], 100 * day)).toEqual({ kind: 'active', ageDays: 0 });
    expect(watchStatus([vault], [entry], 103 * day + 5)).toEqual({ kind: 'active', ageDays: 3 });
    expect(watchStatus([vault], [entry], 129 * day)).toEqual({ kind: 'active', ageDays: 29 });
  });

  it('reports a registration of 30 days or more as inactive, since the server drops it', () => {
    expect(watchStatus([vault], [entry], 130 * day)).toEqual({ kind: 'inactive' });
    expect(watchStatus([vault], [entry], 200 * day)).toEqual({ kind: 'inactive' });
  });

  it('reports a failed registration as inactive even when an older one is still within 30 days', () => {
    expect(watchStatus([vault], [{ ...entry, failed: true }], 101 * day)).toEqual({
      kind: 'inactive',
    });
  });

  it('reports a vault that never registered as inactive once it has been tried', () => {
    expect(watchStatus([vault], [{ ...unregistered, failed: true }], 5 * day)).toEqual({
      kind: 'inactive',
    });
  });

  it('shows the worst of several vaults, and ignores entries of vaults this persona lacks', () => {
    const other = { ...vault, safe: '0x2222222222222222222222222222222222222222' as const };
    const otherEntry = { ...entry, key: `84532|${other.safe}`, failed: true };
    expect(watchStatus([vault, other], [entry, otherEntry], 101 * day)).toEqual({
      kind: 'inactive',
    });
    expect(watchStatus([vault], [entry, otherEntry], 101 * day)).toEqual({
      kind: 'active',
      ageDays: 1,
    });
  });

  it('reads a registration saved before ages were kept as active with no age', () => {
    expect(watchStatus([vault], [unregistered], 5 * day)).toEqual({
      kind: 'active',
      ageDays: null,
    });
  });
});

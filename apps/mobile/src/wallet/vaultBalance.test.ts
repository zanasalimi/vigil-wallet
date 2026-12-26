import { emptyPersona } from '../store/persona';
import type { VaultSummary } from '../vaultbook/types';
import { cacheVaultBalances, vaultSnapshotOf } from './vaultBalance';

const safe = '0x4Ec9F2a3B1c5D6e7F8091a2B3c4D5e6F70819203';

function vault(over: Partial<VaultSummary>): VaultSummary {
  return {
    id: 'v1',
    key: { chainId: 11155111n, safe },
    role: 'owner',
    name: 'My vault',
    peerName: 'Sam',
    peerAddress: '0x4Ec9F2a3B1c5D6e7F8091a2B3c4D5e6F70819203',
    tokens: [],
    status: 'quiet',
    queue: [],
    delayHours: 24,
    legacyKey: false,
    readAt: 1_000,
    balance: 5n * 10n ** 17n,
    ...over,
  };
}

describe('vaultSnapshotOf', () => {
  it('turns a read into a balance snapshot in milliseconds', () => {
    expect(vaultSnapshotOf(vault({}))).toMatchObject({
      chainId: 11155111,
      account: safe,
      native: 5n * 10n ** 17n,
      tokens: [],
      atMs: 1_000_000,
    });
  });

  it('has nothing before the first read', () => {
    expect(vaultSnapshotOf(vault({ balance: null }))).toBeNull();
    expect(vaultSnapshotOf(vault({ readAt: null }))).toBeNull();
  });
});

describe('cacheVaultBalances', () => {
  const key = `11155111:${safe.toLowerCase()}`;

  it('stores the read under the vault address', () => {
    const next = cacheVaultBalances(emptyPersona, [vault({})]);
    expect(next.balances[key]?.native).toBe(5n * 10n ** 17n);
  });

  it('keeps the same object when nothing changed', () => {
    const once = cacheVaultBalances(emptyPersona, [vault({})]);
    expect(cacheVaultBalances(once, [vault({})])).toBe(once);
  });

  it('never replaces a newer read with an older one', () => {
    const once = cacheVaultBalances(emptyPersona, [vault({ readAt: 2_000 })]);
    const next = cacheVaultBalances(once, [vault({ readAt: 1_000, balance: 1n })]);
    expect(next).toBe(once);
  });

  it('skips a vault that was never read', () => {
    const data = emptyPersona;
    expect(cacheVaultBalances(data, [vault({ balance: null })])).toBe(data);
  });
});

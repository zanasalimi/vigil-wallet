import { bookOf, ownerBook, pairingOf, safeA, vaultOf } from '../../test/fakes/adapter';
import type { VaultSummary, VaultsSnapshot } from '../vaultbook/types';
import { queuedWithdrawalBody, vaultPlace, vaultPlaceFromBook } from './vaultQueued';

const safe = '0x52908400098527886E0F7030069857D2E4169EE7';
const now = 1_000_000;
const hour = 3_600;

function snapshot(readyAt: number, value = 2n * 10n ** 18n): VaultsSnapshot {
  const vault = {
    key: { chainId: 84532n, safe },
    queue: [{ nonce: 7n, value, to: '0x1', readyAt }],
  } as unknown as VaultSummary;
  return {
    owned: [vault],
    guarded: [],
    network: { name: 'Base Sepolia', test: true, symbol: 'ETH', decimals: 18 },
  } as unknown as VaultsSnapshot;
}

const lowered = '0x52908400098527886e0f7030069857d2e4169ee7' as const;
const alert = { chainId: 84532, address: lowered, nonce: '7' };

describe('queuedWithdrawalBody', () => {
  it('says how much unlocks and in how many hours', () => {
    expect(queuedWithdrawalBody(alert, snapshot(now + 31 * hour + 600), now)).toBe(
      '2 ETH unlocks in 31 hours. Not you? Stop it from your guardian phone.',
    );
  });

  it('uses the singular, and says so when under an hour is left', () => {
    expect(queuedWithdrawalBody(alert, snapshot(now + hour), now)).toContain('unlocks in 1 hour.');
    expect(queuedWithdrawalBody(alert, snapshot(now + 600), now)).toContain(
      'unlocks in under an hour.',
    );
  });

  it('says it can be released once the wait is over', () => {
    expect(queuedWithdrawalBody(alert, snapshot(now - 5), now)).toBe(
      '2 ETH can be released now. Not you? Stop it from your guardian phone.',
    );
  });

  it('tells the guardian phone to stop it, not to reach for a guardian', () => {
    const owned = snapshot(now + 31 * hour + 600);
    const guarded = { ...owned, owned: [], guarded: owned.owned };
    expect(queuedWithdrawalBody(alert, guarded, now)).toBe(
      '2 ETH unlocks in 31 hours. Not expected? Stop it before the wait ends.',
    );
  });

  it('returns null for another item, another chain or no snapshot', () => {
    expect(queuedWithdrawalBody({ ...alert, nonce: '8' }, snapshot(now + hour), now)).toBeNull();
    expect(queuedWithdrawalBody({ ...alert, chainId: 1 }, snapshot(now + hour), now)).toBeNull();
    expect(queuedWithdrawalBody(alert, null, now)).toBeNull();
  });
});

describe('vaultPlace', () => {
  it('names the vault and its network so repeated alerts can be told apart', () => {
    const named = snapshot(now);
    const owned = named.owned[0];
    if (owned === undefined) throw new Error('fixture has a vault');
    owned.name = 'Savings';
    expect(vaultPlace(alert, named)).toBe('Savings on Base Sepolia');
  });

  it('is null when the vault is not in the snapshot', () => {
    expect(vaultPlace(alert, null)).toBeNull();
    expect(vaultPlace({ ...alert, address: '0x1' }, snapshot(now))).toBeNull();
  });
});

describe('vaultPlaceFromBook', () => {
  const inBook: { chainId: number; address: `0x${string}` } = {
    chainId: 84532,
    address: safeA,
  };

  it('names the vault from the saved book, before any chain read has finished', () => {
    expect(vaultPlaceFromBook(inBook, ownerBook)).toBe('Savings on Base Sepolia');
  });

  it('matches the address whatever its case', () => {
    expect(
      vaultPlaceFromBook({ ...inBook, address: `0x${safeA.slice(2).toUpperCase()}` }, ownerBook),
    ).toBe('Savings on Base Sepolia');
  });

  it('falls back to a plain name when the owner never named the vault', () => {
    const unnamed = bookOf([pairingOf({ ownerName: '' })], [vaultOf()]);
    expect(vaultPlaceFromBook(inBook, unnamed)).toBe('My vault on Base Sepolia');
  });

  it('is null for a vault the book does not hold or an empty book', () => {
    expect(vaultPlaceFromBook({ ...inBook, address: '0x01' }, ownerBook)).toBeNull();
    expect(vaultPlaceFromBook({ ...inBook, chainId: 1 }, ownerBook)).toBeNull();
    expect(vaultPlaceFromBook(inBook, bookOf())).toBeNull();
  });
});

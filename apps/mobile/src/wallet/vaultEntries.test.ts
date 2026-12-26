import type { BookPairing, BookVault, PairingBook, WalletId } from '../../modules/signer';
import { freeVaultName, vaultEntriesOf } from './vaultEntries';

const safe = (n: number) => `0x${String(n).repeat(40)}`;

function pairing(n: number, overrides: Partial<BookPairing> = {}): BookPairing {
  return {
    id: `id${String(n)}`,
    role: 'owner',
    key: { kind: 'account', index: n, walletId: n as WalletId },
    own: safe(1),
    peer: safe(2),
    peerLabel: 'Ana',
    ownerName: '',
    chainId: '84532',
    cooldownSecs: 86_400,
    expirationSecs: 604_800,
    createdAt: '0',
    restored: false,
    ...overrides,
  };
}

function vault(n: number, overrides: Partial<BookVault> = {}): BookVault {
  return {
    pairingId: `id${String(n)}`,
    role: 'owner',
    state: { kind: 'checked' },
    vault: {
      chainId: '84532',
      safe: safe(n),
      delay: safe(5),
      canceller: safe(6),
      guardian: safe(2),
      owner: safe(1),
    },
    legacyKey: false,
    ...overrides,
  };
}

const book = (pairings: BookPairing[], vaults: BookVault[]): PairingBook => ({
  pairings,
  vaults,
  successors: [],
});

describe('vaultEntriesOf', () => {
  it('lists an owned, checked vault with its key, delay and owner wallet', () => {
    const entries = vaultEntriesOf(book([pairing(3)], [vault(3)]));
    expect(entries).toEqual([
      {
        kind: 'vault',
        vault: { chainId: 84532, safe: safe(3) },
        name: 'My vault',
        delay: '24h',
        state: 'ready',
        owner: 3,
      },
    ]);
  });

  it('says a vault whose setup is not finished and a 48 hour delay', () => {
    const entries = vaultEntriesOf(
      book([pairing(3, { cooldownSecs: 172_800 })], [vault(3, { state: { kind: 'provisional' } })]),
    );
    expect(entries[0]).toMatchObject({ state: 'setup_not_finished', delay: '48h' });
  });

  it('marks a vault the chain does not match, when the caller says so', () => {
    const entries = vaultEntriesOf(book([pairing(3)], [vault(3)]), () => true);
    expect(entries[0]?.state).toBe('mismatch');
  });

  it('never lists a vault this phone only guards, or one that is forgotten', () => {
    const entries = vaultEntriesOf(
      book(
        [
          pairing(3, { role: 'guardian', key: { kind: 'guardian', address: safe(9), index: 0 } }),
          pairing(4),
        ],
        [
          vault(3, { role: 'guardian' }),
          vault(4, { state: { kind: 'inactive', successor: safe(7) } }),
        ],
      ),
    );
    expect(entries).toEqual([]);
  });

  it('keeps the book order and numbers unnamed vaults, and cleans a name', () => {
    const entries = vaultEntriesOf(
      book(
        [pairing(3), pairing(4, { ownerName: 'Sav\u202Eings' }), pairing(5)],
        [vault(3), vault(4), vault(5)],
      ),
    );
    expect(entries.map((entry) => entry.name)).toEqual(['My vault', 'Savings', 'My vault 3']);
  });

  it('has no owner wallet when the signer lists none for the account', () => {
    const entries = vaultEntriesOf(
      book([pairing(3, { key: { kind: 'account', index: 3, walletId: null } })], [vault(3)]),
    );
    expect(entries[0]?.owner).toBeNull();
  });

  it('is empty for an empty book', () => {
    expect(vaultEntriesOf(book([], []))).toEqual([]);
  });
});

describe('freeVaultName', () => {
  it('starts with My vault', () => {
    expect(freeVaultName([])).toBe('My vault');
  });

  it('takes the first number nobody has, whatever the case', () => {
    expect(freeVaultName(['my vault'])).toBe('My vault 2');
    expect(freeVaultName(['My vault', 'My vault 2 '])).toBe('My vault 3');
    expect(freeVaultName(['My vault 2'])).toBe('My vault');
  });
});

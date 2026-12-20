import type { Wallet } from '../../modules/signer';
import { walletIdOf } from '../../test/fakes/wallets';
import { emptyPersona, markFileExported } from '../store/persona';
import type { WalletsState } from '../wallet/useWallets';
import { eraseCoverage } from './eraseCoverage';

function wallet(kind: Wallet['kind'], id: number): Wallet {
  return {
    id: walletIdOf(id),
    kind,
    name: `W${String(id)}`,
    address: '0x0000000000000000000000000000000000000001',
    canSign: kind !== 'watch',
    ownsVault: false,
    accountIndex: kind === 'derived' ? id : null,
  };
}

function ready(wallets: Wallet[], over: { backupStale?: boolean; unlisted?: number } = {}) {
  return {
    status: 'ready',
    wallets,
    limit: 8,
    keysExhausted: false,
    discoveryPending: false,
    backupStale: false,
    unlisted: 0,
    ...over,
  } satisfies WalletsState;
}

const withFile = markFileExported(emptyPersona.backup, 5);
const base = { backup: withFile, guarding: false, guardianWords: { state: 'none' } } as const;

describe('eraseCoverage', () => {
  it('has nothing uncovered without imported keys', () => {
    const result = eraseCoverage({ ...base, wallets: ready([wallet('derived', 0)]) });
    expect(result).toEqual({ importedKeys: 0, importedUncovered: false, guardianUncovered: false });
  });

  it('counts imported keys, listed or not, and is covered by a file that is not stale', () => {
    const result = eraseCoverage({
      ...base,
      wallets: ready([wallet('imported', 1), wallet('watch', 2)], { unlisted: 1 }),
    });
    expect(result).toMatchObject({ importedKeys: 2, importedUncovered: false });
  });

  it('is uncovered when the file is older than an import', () => {
    const result = eraseCoverage({
      ...base,
      wallets: ready([wallet('imported', 1)], { backupStale: true }),
    });
    expect(result).toMatchObject({ importedKeys: 1, importedUncovered: true });
  });

  it('is uncovered when no file was ever saved, whatever the words say', () => {
    const result = eraseCoverage({
      ...base,
      backup: { phrase: { state: 'checked', atMs: 1 }, file: null },
      wallets: ready([wallet('imported', 1)]),
    });
    expect(result.importedUncovered).toBe(true);
  });

  it('assumes uncovered when the signer cannot list the wallets', () => {
    for (const wallets of [{ status: 'loading' }, { status: 'locked' }] as const)
      expect(eraseCoverage({ ...base, wallets })).toMatchObject({
        importedKeys: null,
        importedUncovered: true,
      });
  });

  it('flags guardian pairings whose words are not checked, and only then', () => {
    const wallets = ready([]);
    expect(eraseCoverage({ ...base, wallets, guarding: true }).guardianUncovered).toBe(true);
    expect(
      eraseCoverage({
        ...base,
        wallets,
        guarding: true,
        guardianWords: { state: 'checked', atMs: 1 },
      }).guardianUncovered,
    ).toBe(false);
    expect(eraseCoverage({ ...base, wallets, guarding: false }).guardianUncovered).toBe(false);
  });
});

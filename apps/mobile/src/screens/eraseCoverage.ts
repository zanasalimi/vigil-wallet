import type { Wallet } from '../../modules/signer';
import type { BackupStatus, GuardianWordsBackup } from '../store/persona';
import type { WalletsState } from '../wallet/useWallets';

export interface EraseCoverage {
  /** Imported keys on the phone, or null when the signer could not say. */
  importedKeys: number | null;
  /** An imported key exists that no backup file saved after its import holds. Words never cover it. */
  importedUncovered: boolean;
  /** Vaults are guarded here and the guardian words were not written down and checked. */
  guardianUncovered: boolean;
}

/**
 * What an erase would lose for good even though the wallet words or a file exist. The signer
 * flags a file as stale when a key was imported or the list changed after it was saved; there is
 * no per-key import time in the app, so a stale or missing file counts as not covering imports.
 * An unreadable list is treated as uncovered rather than as safe.
 */
export function eraseCoverage(input: {
  wallets: WalletsState;
  backup: BackupStatus;
  guarding: boolean;
  guardianWords: GuardianWordsBackup;
}): EraseCoverage {
  const { wallets, backup, guarding, guardianWords } = input;
  const guardianUncovered = guarding && guardianWords.state !== 'checked';
  if (wallets.status !== 'ready') {
    return { importedKeys: null, importedUncovered: true, guardianUncovered };
  }
  const imported = wallets.wallets.filter((wallet: Wallet) => wallet.kind === 'imported').length;
  const importedKeys = imported + wallets.unlisted;
  const covered = backup.file !== null && !wallets.backupStale;
  return { importedKeys, importedUncovered: importedKeys > 0 && !covered, guardianUncovered };
}

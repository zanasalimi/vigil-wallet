import {
  addWallet,
  addWatchWallet,
  checkWalletName,
  importKeyBegin,
  importKeyCommit,
  importKeyDiscard,
  removeWallet,
  renameWallet,
  type AddWalletResult,
  type CheckWalletNameResult,
  type ImportKeyBeginResult,
  type ImportKeyCommitResult,
  type NameFailure,
  type RemoveWalletResult,
  type RenameWalletResult,
  type WalletFailure,
  type WalletKind,
  type WalletId,
} from '../../modules/signer';
import { addWalletCopy } from '../copy/addWallet';

/** What the add sheet asks of the signer, so a test can answer in its place. */
export interface WalletOps {
  checkName: (name: string, renaming: WalletId | null) => Promise<CheckWalletNameResult>;
  add: (name: string) => Promise<AddWalletResult>;
  addWatch: (address: string, name: string) => Promise<AddWalletResult>;
  importBegin: () => Promise<ImportKeyBeginResult>;
  importCommit: (
    handle: Parameters<typeof importKeyCommit>[0],
    name: string,
  ) => Promise<ImportKeyCommitResult>;
  importDiscard: (handle: Parameters<typeof importKeyDiscard>[0]) => Promise<void>;
  rename: (id: WalletId, name: string) => Promise<RenameWalletResult>;
  remove: (id: WalletId, pending: boolean) => Promise<RemoveWalletResult>;
}

export const signerWalletOps: WalletOps = {
  checkName: checkWalletName,
  add: addWallet,
  addWatch: addWatchWallet,
  importBegin: importKeyBegin,
  importCommit: importKeyCommit,
  importDiscard: importKeyDiscard,
  rename: renameWallet,
  remove: removeWallet,
};

type NamePrefix = 'Wallet' | 'Watched' | 'Imported';

const normal = (name: string): string => name.trim().toLowerCase();

/** The smallest free number: wallets count up from 2 because the first one is "Main". */
export function defaultNameFor(prefix: NamePrefix, taken: readonly string[]): string {
  const used = new Set(taken.map(normal));
  for (let n = prefix === 'Wallet' ? 2 : 1; ; n += 1) {
    const candidate = `${prefix} ${String(n)}`;
    if (!used.has(normal(candidate))) return candidate;
  }
}

export function nameFailureMessage(failure: NameFailure, name: string): string {
  switch (failure) {
    case 'name_empty':
      return addWalletCopy.name.empty;
    case 'name_too_long':
      return addWalletCopy.name.tooLong;
    case 'name_taken':
      return addWalletCopy.name.taken(name);
    case 'name_address_like':
      return addWalletCopy.name.addressLike;
  }
}

export interface FailureContext {
  limit: number;
  name: string;
  /** What the address is already listed as, when the signer said it is taken. */
  listed: WalletKind | null;
}

/** Words for a refused add. Null means the signer is locked: the sheet closes without a message. */
export function addFailureMessage(failure: WalletFailure, context: FailureContext): string | null {
  switch (failure) {
    case 'locked':
      return null;
    case 'full':
      return addWalletCopy.full.sentence(context.limit);
    case 'keys_exhausted':
      return addWalletCopy.keysExhausted;
    case 'unreadable':
      return addWalletCopy.unreadable;
    case 'address_taken':
      return context.listed === 'watch'
        ? addWalletCopy.watch.alreadyWatching
        : addWalletCopy.watch.alreadyWallet;
    case 'own_address':
      return addWalletCopy.watch.ownAddress;
    case 'failed':
      return addWalletCopy.failed;
    case 'name_empty':
    case 'name_too_long':
    case 'name_taken':
    case 'name_address_like':
      return nameFailureMessage(failure, context.name);
  }
}

type ImportBeginFailure = Exclude<ImportKeyBeginResult['status'], 'ready'>;

/** Words for a refused import. A duplicate and a key of this phone's own read the same, so neither is revealed. */
export function importBeginMessage(status: ImportBeginFailure, limit: number): string | null {
  switch (status) {
    case 'cancelled':
    case 'locked':
      return null;
    case 'invalid':
      return addWalletCopy.import.invalid;
    case 'key_held':
      return addWalletCopy.import.keyHeld;
    case 'watch_exists':
      return addWalletCopy.import.watchExists;
    case 'full':
      return addWalletCopy.full.sentence(limit);
    case 'failed':
      return addWalletCopy.import.failed;
  }
}

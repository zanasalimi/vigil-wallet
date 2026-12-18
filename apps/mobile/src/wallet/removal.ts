import type { RemoveWalletResult, Wallet } from '../../modules/signer';
import { removeCopy } from '../copy/addWallet';

/** The core decides; this is the advisory check that lets a screen explain before the person asks. */
export function removalBlock(
  wallet: Wallet,
  wallets: readonly Wallet[],
  vaultName: string | null,
): string | null {
  if (wallet.ownsVault) return removeCopy.blocked.ownsVault(wallet.name, vaultName ?? 'a vault');
  if (wallet.kind === 'derived' && wallets.filter((entry) => entry.kind === 'derived').length < 2) {
    return removeCopy.blocked.lastDerived;
  }
  return null;
}

/** Words for a removal that did not happen. Null: the person cancelled or the phone locked, which say nothing. */
export function removalFailureMessage(
  result: Exclude<RemoveWalletResult, 'removed'>,
  wallet: Wallet,
  vaultName: string | null,
): string | null {
  switch (result) {
    case 'cancelled':
    case 'locked':
      return null;
    case 'owns_vault':
      return removeCopy.blocked.ownsVault(wallet.name, vaultName ?? 'a vault');
    case 'last_derived':
      return removeCopy.blocked.lastDerived;
    case 'pending':
      return removeCopy.blocked.pending;
    case 'unknown':
    case 'unreadable':
    case 'failed':
      return removeCopy.failed;
  }
}

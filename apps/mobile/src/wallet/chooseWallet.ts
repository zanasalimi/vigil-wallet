import type { Wallet } from '../../modules/signer';
import { chooseCopy } from '../copy/addWallet';
import { removalBlock } from './removal';

export type ChooseVariant = 'send' | 'connect' | 'owner' | 'payer' | 'remove';

/** The wallets a flow may offer. A watched address and a vault are never signers. */
export function eligibleFor(variant: ChooseVariant, wallets: readonly Wallet[]): Wallet[] {
  switch (variant) {
    case 'send':
    case 'connect':
    case 'payer':
      return wallets.filter((wallet) => wallet.canSign);
    case 'owner':
      return wallets.filter((wallet) => wallet.kind === 'derived' && !wallet.ownsVault);
    case 'remove':
      return wallets.filter((wallet) => removalBlock(wallet, wallets, null) === null);
  }
}

/** The one wallet to use without asking, or null when the person has to choose (or there is none). */
export function soleEligible(variant: ChooseVariant, wallets: readonly Wallet[]): Wallet | null {
  const only = eligibleFor(variant, wallets);
  return only.length === 1 ? (only[0] ?? null) : null;
}

/** The line under the list that names who is missing, or null when everyone is there. */
export function chooseNote(variant: ChooseVariant, wallets: readonly Wallet[]): string | null {
  const shown = eligibleFor(variant, wallets).length;
  if (variant === 'remove') return chooseCopy.notes.remove;
  if (shown === wallets.length) return null;
  return variant === 'owner' ? chooseCopy.notes.owner : chooseCopy.notes.watch;
}

export type OwnerEmptyCase = 'room' | 'full' | 'exhausted';

export function ownerEmptyCase(
  count: number,
  limit: number,
  keysExhausted: boolean,
): OwnerEmptyCase {
  if (count >= limit) return 'full';
  return keysExhausted ? 'exhausted' : 'room';
}

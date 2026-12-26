import type { PairingBook } from '../../modules/signer';
import { yourGuardian } from '../copy/vaults';
import { displayVaultName } from '../components/vaultName';
import { looksLikeModel } from '../pairing/label';

/** "Ana", "Ana and Leo", "Ana, Leo and Sam": how a short list of people reads in a sentence. */
export function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
}

/** The owners of the vaults this phone guards, each once, in the order the book lists them. */
export function guardianOwnerNames(book: PairingBook): string[] {
  const names = book.pairings
    .filter((pairing) => pairing.role === 'guardian')
    .map((pairing) => pairing.peerLabel.trim())
    .filter((name) => name.length > 0);
  return [...new Set(names)];
}

/**
 * How the other phone's label reads on screen. A hardware model (older pairings still hold one) is
 * replaced by a role word, so a device identifier is never drawn as a person's name.
 */
export function displayPeerName(label: string, peerIsGuardian: boolean): string {
  if (looksLikeModel(label)) return peerIsGuardian ? yourGuardian : 'The owner';
  return displayVaultName(label);
}

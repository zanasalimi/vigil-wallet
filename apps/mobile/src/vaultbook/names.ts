import type { PairingBook } from '../../modules/signer';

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

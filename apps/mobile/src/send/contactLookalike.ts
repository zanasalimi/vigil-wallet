import { findLookalike } from '../address/address';
import { knownAddresses, type RecipientContext } from './recipient';

/**
 * The saved, recent or own address a new contact imitates, by the same rule that warns on the
 * recipient field, so the two screens never disagree about what looks alike.
 */
export function contactLookalike(
  address: string,
  context: Pick<RecipientContext, 'contacts' | 'recents' | 'own' | 'now'>,
): { address: string; label: string } | null {
  return findLookalike(address, knownAddresses(context), context.now);
}

import { isAddressEqual, type Address } from 'viem';

import { permit2 } from './confirm';

/**
 * A name only for a spender the app itself knows. A name an app puts in its own metadata is a
 * claim, and a hostile one is the point of an attack, so it is never used here: the caller shows
 * "an app" and the full address instead.
 */
export function spenderName(spender: Address): string | null {
  return isAddressEqual(spender, permit2) ? 'Permit2' : null;
}

import { isAddressEqual, type Address } from 'viem';

import { permit2 } from './confirm';

/** Where an app's name comes from. Only a source the app itself trusts may be installed. */
export interface SpenderNames {
  /** `chainId` is left out where the caller does not know it; a name that depends on it is then not given. */
  nameOf(spender: Address, chainId?: number): string | null;
}

/**
 * What is compiled into the app. The core's contract registry would be read here too once it is
 * exposed through the FFI; until then only Permit2 is named and every other spender shows its
 * address.
 */
export const registrySpenderNames: SpenderNames = {
  nameOf: (spender) => (isAddressEqual(spender, permit2) ? 'Permit2' : null),
};

let active: SpenderNames = registrySpenderNames;

/** The debug-only kit scenario swaps this to show the kit's names; nothing else should. */
export function setSpenderNames(source: SpenderNames): void {
  active = source;
}

export function currentSpenderNames(): SpenderNames {
  return active;
}

/**
 * A name only for a spender the app itself knows. A name an app puts in its own metadata is a
 * claim, and a hostile one is the point of an attack, so it is never used here: the caller shows
 * the address instead.
 */
export function spenderName(spender: Address, chainId?: number): string | null {
  return active.nameOf(spender, chainId);
}

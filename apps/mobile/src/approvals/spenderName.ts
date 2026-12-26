import * as core from '@vigil/core-ffi';
import { getAddress, type Address } from 'viem';

/** Where an app's name comes from. Only a source the app itself trusts may be installed. */
export interface SpenderNames {
  /** `chainId` is left out where the caller does not know it; a name that depends on it is then not given. */
  nameOf(spender: Address, chainId?: number): string | null;
}

/**
 * The core's verified contract registry: Permit2 and the routers, pools and relayers of the
 * big protocols, each pinned to the chains it was published for. A spender it does not know, an
 * unknown chain's router or anything that is not an address has no name, and the caller shows
 * the short address. Where the chain is not known, only the contracts named on every chain
 * (Permit2) answer.
 */
export const registrySpenderNames: SpenderNames = {
  nameOf(spender, chainId) {
    try {
      return core.contractName(BigInt(chainId ?? 0), getAddress(spender)) ?? null;
    } catch {
      return null;
    }
  },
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

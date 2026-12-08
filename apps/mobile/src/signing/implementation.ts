import { getAddress, isAddressEqual, type Address, type Hex } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';

/** `bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)`. */
export const eip1967ImplementationSlot: Hex =
  '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

/** A proxy the simulation loaded and the implementation it showed. */
export interface ProxyImplementation {
  proxy: Address;
  implementation: Address;
}

function addressOfWord(word: Hex): Address | null {
  const body = word.slice(2).padStart(64, '0');
  if (!/^0{24}[0-9a-fA-F]{40}$/.test(body)) return null;
  const tail = `0x${body.slice(24)}`;
  return /^0x0{40}$/.test(tail) ? null : getAddress(tail);
}

/**
 * Reads each proxy's implementation slot again from the app's own readers and compares it
 * with what the simulation saw. Any difference, an unreadable slot, or a reader that cannot
 * answer counts as changed: an upgrade between simulation and inclusion is the attack, so
 * doubt blocks.
 */
export async function implementationChanged(
  access: ChainAccess,
  chain: SupportedChain,
  expected: readonly ProxyImplementation[],
): Promise<boolean> {
  if (expected.length === 0) return false;
  const readers = access.display(chain, 2);
  if (readers.length === 0) return true;
  for (const entry of expected) {
    const reads = await Promise.allSettled(
      readers.map((reader) => reader.storageAt(entry.proxy, eip1967ImplementationSlot)),
    );
    for (const read of reads) {
      if (read.status !== 'fulfilled') return true;
      const now = addressOfWord(read.value);
      if (now === null || !isAddressEqual(now, entry.implementation)) return true;
    }
  }
  return false;
}

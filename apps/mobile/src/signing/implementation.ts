import { getAddress, isAddressEqual, type Address, type Hex } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';

/** `bytes32(uint256(keccak256("eip1967.proxy.implementation")) - 1)`. */
export const eip1967ImplementationSlot: Hex =
  '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

/**
 * Code an account runs and where it pointed during the simulation: a proxy's implementation
 * slot, or the delegate an EIP-7702 account had set. `kind` is absent on a proxy.
 */
export interface ProxyImplementation {
  proxy: Address;
  implementation: Address;
  kind?: 'proxy' | 'delegation';
}

/** An EIP-7702 account's code is this prefix and its delegate, and nothing else. */
const delegationPrefix = '0xef0100';

function delegateOfCode(code: Hex): Address | null {
  const lower = code.toLowerCase();
  if (!lower.startsWith(delegationPrefix) || lower.length !== delegationPrefix.length + 40) {
    return null;
  }
  return getAddress(`0x${lower.slice(delegationPrefix.length)}`);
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
    const delegation = entry.kind === 'delegation';
    const reads = await Promise.allSettled(
      readers.map((reader) =>
        delegation
          ? reader.code(entry.proxy)
          : reader.storageAt(entry.proxy, eip1967ImplementationSlot),
      ),
    );
    for (const read of reads) {
      if (read.status !== 'fulfilled') return true;
      const now = delegation ? delegateOfCode(read.value) : addressOfWord(read.value);
      if (now === null || !isAddressEqual(now, entry.implementation)) return true;
    }
  }
  return false;
}

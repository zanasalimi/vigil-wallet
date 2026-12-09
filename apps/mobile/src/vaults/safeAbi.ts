import { parseAbi } from 'viem';

/** The read side of the pinned Safe: its owners and modules for recovery, and the nonce a transaction is signed for. */
export const safeAbi = parseAbi([
  'function getOwners() view returns (address[])',
  'function nonce() view returns (uint256)',
  'function getModulesPaginated(address start, uint256 pageSize) view returns (address[] array, address next)',
]);

/** The Safe's list sentinel: where a module page starts, and what `next` is on the last page. */
export const safeSentinel = '0x0000000000000000000000000000000000000001';

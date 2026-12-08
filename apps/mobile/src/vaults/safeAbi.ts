import { parseAbi } from 'viem';

/** The read side of the pinned Safe that recovery needs to find a vault's owners and modules. */
export const safeAbi = parseAbi([
  'function getOwners() view returns (address[])',
  'function getModulesPaginated(address start, uint256 pageSize) view returns (address[] array, address next)',
]);

/** The Safe's list sentinel: where a module page starts, and what `next` is on the last page. */
export const safeSentinel = '0x0000000000000000000000000000000000000001';

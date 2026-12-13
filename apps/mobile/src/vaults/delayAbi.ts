import { parseAbi } from 'viem';

/** The read side of the pinned Zodiac Delay module. Writes are built by the core. */
export const delayAbi = parseAbi([
  'function txNonce() view returns (uint256)',
  'function queueNonce() view returns (uint256)',
  'function txCooldown() view returns (uint256)',
  'function txExpiration() view returns (uint256)',
  'function txHash(uint256 nonce) view returns (bytes32)',
  'function txCreatedAt(uint256 nonce) view returns (uint256)',
]);

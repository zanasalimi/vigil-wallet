import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { TransactionRequest } from './signer';

/** Used where the chain's own limit is not read: the summary only needs a plausible ceiling. */
export const blockGasLimitFallback = 30_000_000n;

/**
 * The newest block as the first signing reader sees it, for the core's clock. A failed read
 * gives null and the core falls back to the system clock, which its rules treat as safe.
 */
export async function readSigningHead(
  access: ChainAccess,
  chainId: number,
): Promise<TransactionRequest['head']> {
  try {
    const pair = access.signingPair(chainById(chainId));
    if (pair === null) return null;
    const head = await pair[0].head();
    return {
      baseFeePerGas: head.baseFeePerGas ?? 0n,
      gasLimit: blockGasLimitFallback,
      timestamp: head.timestamp,
    };
  } catch {
    return null;
  }
}

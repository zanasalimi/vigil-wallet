import { chainById } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import type { TransactionRequest } from './signer';

/** Used where the chain's own limit is not read: the summary only needs a plausible ceiling. */
export const blockGasLimitFallback = 30_000_000n;

/**
 * The newest block for the core, from both signing readers: the lower base fee, so one source
 * cannot loosen the fee bound, and the newer time. With no answer it is null and the core falls
 * back to the system clock, which its rules treat as safe.
 */
export async function readSigningHead(
  access: ChainAccess,
  chainId: number,
): Promise<TransactionRequest['head']> {
  try {
    const pair = access.signingPair(chainById(chainId));
    if (pair === null) return null;
    const reads = await Promise.allSettled(pair.map((reader) => reader.head()));
    const heads = reads.flatMap((read) => (read.status === 'fulfilled' ? [read.value] : []));
    const [first, ...others] = heads.map((head) => ({
      baseFeePerGas: head.baseFeePerGas ?? 0n,
      gasLimit: blockGasLimitFallback,
      timestamp: head.timestamp,
    }));
    if (first === undefined) return null;
    return others.reduce(
      (merged, next) => ({
        ...merged,
        baseFeePerGas:
          next.baseFeePerGas < merged.baseFeePerGas ? next.baseFeePerGas : merged.baseFeePerGas,
        timestamp: next.timestamp > merged.timestamp ? next.timestamp : merged.timestamp,
      }),
      first,
    );
  } catch {
    return null;
  }
}

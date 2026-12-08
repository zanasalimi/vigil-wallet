import { keccak256, type Hex } from 'viem';

import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';

export type BroadcastFailure = 'slot-used' | 'fee-up' | 'balance' | 'unreachable';
export type BroadcastResult = { ok: true; hash: Hex } | { ok: false; reason: BroadcastFailure };

function failureOf(error: unknown): BroadcastFailure {
  const message = (error instanceof Error ? error.message : '').toLowerCase();
  if (/nonce too low|replacement transaction underpriced|nonce.*already/.test(message))
    return 'slot-used';
  if (message.includes('insufficient funds')) return 'balance';
  if (/underpriced|max fee per gas less than|fee cap|gas price below/.test(message))
    return 'fee-up';
  return 'unreachable';
}

/**
 * Sends the signed transaction to two endpoints; one accepting it is enough. The hash is
 * computed from the bytes that were signed, never taken from a node's reply.
 */
export async function broadcastTransaction(
  access: ChainAccess,
  chain: SupportedChain,
  raw: Hex,
): Promise<BroadcastResult> {
  const readers = access.display(chain, 2);
  if (readers.length === 0) return { ok: false, reason: 'unreachable' };
  const hash = keccak256(raw);
  const results = await Promise.allSettled(readers.map((reader) => reader.broadcast(raw)));
  if (results.some((result) => result.status === 'fulfilled')) return { ok: true, hash };

  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason as unknown] : [],
  );
  // A node that already holds the transaction answers with an error, but it is in the pool.
  if (
    failures.some((error) =>
      /already known|known transaction|already imported/i.test(
        error instanceof Error ? error.message : '',
      ),
    )
  ) {
    return { ok: true, hash };
  }
  const classified = failures.map(failureOf).find((reason) => reason !== 'unreachable');
  return { ok: false, reason: classified ?? 'unreachable' };
}

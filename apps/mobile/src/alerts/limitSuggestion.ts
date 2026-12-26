import { isAddressEqual, type Address } from 'viem';

import type { HistoryEntry } from '../history/build';

/** How far back sends to an app count as how much of the token it really needs. */
export const suggestionWindowMs = 90 * 86_400_000;

export interface LimitTarget {
  chainId: number;
  spender: Address;
  token: Address;
}

/**
 * What the user actually sent to this app in this token recently, in base units. The limit
 * offered on a new unlimited approval comes from that and nothing else: with no history there is
 * no number to suggest, and the user is asked to pick one.
 */
export function suggestLimit(
  entries: readonly HistoryEntry[],
  target: LimitTarget,
  nowMs: number,
): bigint | null {
  const total = entries
    .filter(
      (entry) =>
        entry.direction === 'sent' &&
        entry.status === 'confirmed' &&
        entry.event === undefined &&
        entry.chainId === target.chainId &&
        entry.token !== null &&
        isAddressEqual(entry.token, target.token) &&
        isAddressEqual(entry.counterparty, target.spender) &&
        nowMs - entry.atMs <= suggestionWindowMs,
    )
    .reduce((sum, entry) => sum + entry.amount, 0n);
  return total > 0n ? total : null;
}

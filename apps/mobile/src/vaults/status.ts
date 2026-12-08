import type { DelayState } from './types';

export type ItemStatus = 'cooling' | 'ready' | 'expired';

/**
 * The Delay module lets an item run from `queuedAt + cooldown` and, when it has an expiry,
 * until that long after. Every time here is the chain's, never the phone's clock.
 */
export function itemTimes(
  queuedAt: bigint,
  state: DelayState,
): { unlocksAt: bigint; expiresAt: bigint | null } {
  const unlocksAt = queuedAt + state.cooldown;
  return { unlocksAt, expiresAt: state.expiration === 0n ? null : unlocksAt + state.expiration };
}

export function itemStatus(queuedAt: bigint, state: DelayState): ItemStatus {
  const { unlocksAt, expiresAt } = itemTimes(queuedAt, state);
  if (state.headTimestamp < unlocksAt) return 'cooling';
  if (expiresAt !== null && state.headTimestamp > expiresAt) return 'expired';
  return 'ready';
}

/** Whole seconds until the unlock time, never negative. */
export function countdownSeconds(unlocksAt: bigint, headTimestamp: bigint): number {
  return unlocksAt <= headTimestamp ? 0 : Number(unlocksAt - headTimestamp);
}

/** The Delay is a queue: only the head can run, and only while it is ready. */
export function nextExecutable(nonce: bigint, txNonce: bigint, status: ItemStatus): boolean {
  return nonce === txNonce && status === 'ready';
}

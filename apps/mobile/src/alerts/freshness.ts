import type { WatcherHead } from '../api/flags';

const dayMs = 86_400_000;
const lateAfterMs = 2 * 60_000;
// Once late, the watcher must be back under this to count as current again.
const recoveredBelowMs = 60_000;
const limitedAfterMs = 5 * 60_000;

export interface ChainClock {
  id: number;
  blocksPerDay: number;
}

/**
 * How far behind the chains the watcher last reported, in time: the oldest head among the
 * chains in use, with the gap in blocks turned into time by each chain's block time.
 * Null when there is nothing to compare.
 */
export function watcherLag(input: {
  heads: readonly WatcherHead[];
  chainHeads: Readonly<Record<number, bigint | undefined>>;
  chains: readonly ChainClock[];
}): number | null {
  let worst: number | null = null;
  for (const chain of input.chains) {
    const head = input.heads.find((item) => item.chainId === chain.id);
    const now = input.chainHeads[chain.id];
    if (head === undefined || now === undefined) continue;
    const behind = now > head.blockNumber ? now - head.blockNumber : 0n;
    const lag = Math.round(Number(behind) * (dayMs / chain.blocksPerDay));
    if (worst === null || lag > worst) worst = lag;
  }
  return worst;
}

export type WatcherStatus = 'unknown' | 'current' | 'late';

/**
 * `previous` makes the answer sticky: a lag hovering around the line would otherwise raise and
 * drop the "late" notice on every poll, and a failed head read says nothing about the watcher.
 */
export function watcherStatus(
  lagMs: number | null,
  previous: WatcherStatus = 'unknown',
): WatcherStatus {
  if (lagMs === null) return previous;
  if (lagMs > lateAfterMs) return 'late';
  return previous === 'late' && lagMs > recoveredBelowMs ? 'late' : 'current';
}

export type FeedStatus = 'ok' | 'limited';

export interface FeedHealth {
  succeeded(nowMs: number): void;
  failed(nowMs: number): void;
  /** `limited` once the feed has been unreachable or unverifiable for over five minutes. */
  status(nowMs: number): FeedStatus;
  lastGoodAtMs(): number | null;
}

/** Counts from the first failure after the last good fetch while the app stays open. */
export function createFeedHealth(): FeedHealth {
  let lastGood: number | null = null;
  let firstFailure: number | null = null;
  return {
    succeeded(nowMs) {
      lastGood = nowMs;
      firstFailure = null;
    },
    failed(nowMs) {
      firstFailure ??= nowMs;
    },
    status(nowMs) {
      return firstFailure !== null && nowMs - firstFailure > limitedAfterMs ? 'limited' : 'ok';
    },
    lastGoodAtMs: () => lastGood,
  };
}

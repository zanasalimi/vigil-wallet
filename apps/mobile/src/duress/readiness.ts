import type { HistoryEntry } from '../history/build';

export interface Readiness {
  funded: boolean;
  active: boolean;
  aged: boolean;
}

const sevenDaysMs = 7 * 86_400_000;

/**
 * Whether a wallet would look lived in. It reads only the real chain history, so nothing about
 * it is stored or made up.
 */
export function readiness(entries: readonly HistoryEntry[], nowMs: number): Readiness {
  const received = entries.filter((e) => e.direction === 'received' && e.status === 'confirmed');
  const firstFunding = received.reduce<number | null>(
    (oldest, e) => (oldest === null || e.atMs < oldest ? e.atMs : oldest),
    null,
  );
  return {
    funded: received.length > 0,
    active: entries.some((e) => e.direction === 'sent' && e.status === 'confirmed'),
    aged: firstFunding !== null && nowMs - firstFunding >= sevenDaysMs,
  };
}

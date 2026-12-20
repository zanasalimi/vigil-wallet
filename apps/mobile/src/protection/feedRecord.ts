import type { FlagsResult, SimulationProbe, WatcherHead } from '../api/flags';
import { createStore, type Store } from '../store/store';

/** What the app knows about the signed feed in this process, on the monotonic clock. */
export interface FeedObservation {
  verifiedAtMs: number | null;
  lastAttempt: 'verified' | 'unverified' | 'unreachable' | null;
  /** From the last feed that verified; a feed that failed its checks never replaces them. */
  watcherHead: readonly WatcherHead[];
  simulation: readonly SimulationProbe[];
}

export const emptyObservation: FeedObservation = {
  verifiedAtMs: null,
  lastAttempt: null,
  watcherHead: [],
  simulation: [],
};

export interface FeedRecord {
  observation: Store<FeedObservation>;
  /** Wraps the feed fetch so every attempt, from the poll or a wake, is noted in one place. */
  observe(fetch: (since: string | undefined) => Promise<FlagsResult>): typeof fetch;
}

export function createFeedRecord(monotonicMs: () => number): FeedRecord {
  const observation = createStore<FeedObservation>(emptyObservation);
  return {
    observation,
    observe(fetch) {
      return async (since) => {
        const result = await fetch(since).catch((): FlagsResult => ({
          ok: false,
          reason: 'unavailable',
        }));
        if (result.ok) {
          observation.set({
            verifiedAtMs: monotonicMs(),
            lastAttempt: 'verified',
            watcherHead: result.watcherHead,
            simulation: result.simulation,
          });
        } else {
          observation.set((before) => ({
            ...before,
            lastAttempt: result.reason === 'unverified' ? 'unverified' : 'unreachable',
          }));
        }
        return result;
      };
    },
  };
}

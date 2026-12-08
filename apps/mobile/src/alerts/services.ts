import { createStore, type Store } from '../store/store';
import type { PersonaData } from '../store/persona';
import type { InstallFlags, InstallStorage } from './cache';
import { createFeedHealth, type FeedHealth } from './freshness';
import { emptyInstallFlags } from './cache';
import type { NotificationsPort, WakeEvents } from '../push/port';
import type { FilterPort } from './installNative';
import type { PushSchedule } from '../push/schedule';
import type { FlagMatcher, WatchedVault } from './types';

/**
 * Alert state that belongs to the install, not to a persona. Both personas read the same cache
 * and the same notification service, so nothing here tells them apart.
 */
export interface AlertServices {
  install: Store<InstallFlags>;
  /** Where the install keeps its cache between launches; null until the native store has it. */
  storage: InstallStorage | null;
  health: FeedHealth;
  /** Decides which flags concern a persona. The core makes this call, never JavaScript. */
  matcher: FlagMatcher;
  /** Moves a persona's share of the union filter; null in a build without the native signer. */
  filter: FilterPort | null;
  /** Null in a build without a notification service: the app then only polls. */
  notifications: NotificationsPort | null;
  /** Null when the build has no notification service; then nothing wakes or routes the app. */
  wakes: WakeEvents | null;
  pushSchedule: Store<PushSchedule>;
  /** The vaults the open persona owns. */
  vaultsOf: (persona: PersonaData) => readonly WatchedVault[];
}

export function createAlertServices(options: {
  matcher: FlagMatcher;
  storage?: InstallStorage | null;
  filter?: FilterPort | null;
  notifications?: NotificationsPort | null;
  wakes?: WakeEvents | null;
}): AlertServices {
  return {
    install: createStore<InstallFlags>(emptyInstallFlags),
    storage: options.storage ?? null,
    filter: options.filter ?? null,
    health: createFeedHealth(),
    matcher: options.matcher,
    notifications: options.notifications ?? null,
    wakes: options.wakes ?? null,
    pushSchedule: createStore<PushSchedule>({ nextAtMs: null }),
    vaultsOf: (persona) =>
      persona.vaults.map((record) => ({
        chainId: record.config.chainId,
        safe: record.config.safe,
        delay: record.config.delay,
      })),
  };
}

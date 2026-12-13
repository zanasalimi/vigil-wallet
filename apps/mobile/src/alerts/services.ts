import { getAddress, isAddress } from 'viem';

import type { PairedState } from '../../modules/signer';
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
  /** The vaults the open persona owns or, on a guardian install, is paired to. */
  vaultsOf: (persona: PersonaData) => readonly WatchedVault[];
}

/**
 * The vaults this persona's own store lists, plus the ones its native pairing pinned. A
 * guardian install keeps no record until its guardian screen first opens, but a flag for the
 * vault wakes it from the start and has to reach its alerts.
 */
function watchedVaults(persona: PersonaData, paired: (() => PairedState) | null): WatchedVault[] {
  const watched: WatchedVault[] = persona.vaults.map((record) => ({
    chainId: record.config.chainId,
    safe: record.config.safe,
    delay: record.config.delay,
  }));
  for (const pinned of paired?.().vaults ?? []) {
    const chainId = Number(pinned.chainId);
    if (!Number.isSafeInteger(chainId) || !isAddress(pinned.safe) || !isAddress(pinned.delay)) {
      continue;
    }
    const safe = getAddress(pinned.safe);
    if (
      !watched.some(
        (vault) => vault.chainId === chainId && vault.safe.toLowerCase() === safe.toLowerCase(),
      )
    ) {
      watched.push({ chainId, safe, delay: getAddress(pinned.delay) });
    }
  }
  return watched;
}

export function createAlertServices(options: {
  matcher: FlagMatcher;
  /** The signer's pairing record for the open persona; null in a build without it. */
  paired?: (() => PairedState) | null;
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
    vaultsOf: (persona) => watchedVaults(persona, options.paired ?? null),
  };
}

import { getAddress, isAddress } from 'viem';

import type { PairingBook } from '../../modules/signer';
import { createStore, type Store } from '../store/store';
import type { PersonaData } from '../store/persona';
import type { InstallFlags, InstallStorage } from './cache';
import { createFeedHealth, type FeedHealth } from './freshness';
import { emptyInstallFlags } from './cache';
import type { NotificationsPort, WakeEvents } from '../push/port';
import { createFeedRecord, type FeedRecord } from '../protection/feedRecord';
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
  /** Every feed attempt as the protection status needs it; the feed fetch is wrapped by it. */
  feed: FeedRecord;
  /** Decides which flags concern a persona. The core makes this call, never JavaScript. */
  matcher: FlagMatcher;
  /** Moves a persona's share of the union filter; null in a build without the native signer. */
  filter: FilterPort | null;
  /** Null in a build without a notification service: the app then only polls. */
  notifications: NotificationsPort | null;
  /** Null when the build has no notification service; then nothing wakes or routes the app. */
  wakes: WakeEvents | null;
  pushSchedule: Store<PushSchedule>;
  /** The vaults the open persona owns or guards, from its own store and the signer's book. */
  vaultsOf: (persona: PersonaData, book: PairingBook) => readonly WatchedVault[];
}

/**
 * The vaults this persona's own store lists, plus the live ones the signer's book holds. A
 * guardian install keeps no record until it first reads a vault, but a flag for the vault
 * wakes it from the start and has to reach its alerts. A vault that was forgotten or handed
 * to a new guardian is no longer watched.
 */
function watchedVaults(persona: PersonaData, book: PairingBook): WatchedVault[] {
  const watched: WatchedVault[] = persona.vaults.map((record) => ({
    chainId: record.config.chainId,
    safe: record.config.safe,
    delay: record.config.delay,
  }));
  for (const entry of book.vaults) {
    if (entry.state.kind === 'inactive') continue;
    const pinned = entry.vault;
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
    feed: createFeedRecord(() => performance.now()),
    matcher: options.matcher,
    notifications: options.notifications ?? null,
    wakes: options.wakes ?? null,
    pushSchedule: createStore<PushSchedule>({ nextAtMs: null }),
    vaultsOf: watchedVaults,
  };
}

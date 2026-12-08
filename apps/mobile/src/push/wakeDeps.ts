import {
  decodeInstallFlags,
  emptyInstallFlags,
  syncFlags,
  type InstallStorage,
} from '../alerts/cache';
import type { Flag, FlagsResult } from '../api/flags';
import { createStore } from '../store/store';
import type { NotificationsPort } from './port';
import type { WakeDeps } from './wake';

/** Install-level inputs of a background wake. None of them belongs to a persona. */
export interface WakeSources {
  fetch: (since: string | undefined) => Promise<FlagsResult>;
  storage: InstallStorage;
  /** Whether anything in these flags concerns this install; runs in the core. */
  matcher: (flags: readonly Flag[]) => Promise<boolean>;
  notifications: Pick<NotificationsPort, 'showAlertNotification'>;
}

/**
 * Loads the shared flag cache and ties the handler's steps to it. Only flags the fetch added
 * count as fresh, and only once the install has a cursor: before the first foreground sync
 * the whole feed would look new, and a wake must not announce history.
 */
export async function createWakeDeps(sources: WakeSources): Promise<WakeDeps> {
  const stored = await sources.storage.load();
  const state = createStore(stored === null ? emptyInstallFlags : decodeInstallFlags(stored));
  const before = state.get();
  const known = new Set(before.flags.map((item) => item.id));
  return {
    sync: () => syncFlags({ fetch: sources.fetch, state, storage: sources.storage }),
    fresh: () =>
      before.cursor === null ? [] : state.get().flags.filter((item) => !known.has(item.id)),
    matches: (flags) => sources.matcher(flags),
    notify: () => sources.notifications.showAlertNotification(),
    sleep: () => Promise.resolve(),
  };
}

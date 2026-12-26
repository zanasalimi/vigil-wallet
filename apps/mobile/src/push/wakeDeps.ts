import {
  decodeInstallFlags,
  emptyInstallFlags,
  syncFlags,
  type InstallStorage,
} from '../alerts/cache';
import type { FeedEnvelope, FlagsResult } from '../api/flags';
import { createStore } from '../store/store';
import type { NotificationsPort } from './port';
import type { WakeDeps } from './wake';

/** Install-level inputs of a background wake. None of them belongs to a persona. */
export interface WakeSources {
  fetch: (since: string | undefined) => Promise<FlagsResult>;
  storage: InstallStorage;
  /** Whether anything in these fetched pages concerns this install; runs in the core. */
  matcher: (pages: readonly FeedEnvelope[]) => Promise<boolean>;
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
  // The core checks the pages as the server sent them, so the last good fetch's are kept here.
  let pages: readonly FeedEnvelope[] = [];
  const fetch = async (since: string | undefined): Promise<FlagsResult> => {
    const result = await sources.fetch(since);
    pages = result.ok ? result.pages : [];
    return result;
  };
  return {
    sync: () => syncFlags({ fetch, state, storage: sources.storage }),
    fresh: () =>
      before.cursor === null ? [] : state.get().flags.filter((item) => !known.has(item.id)),
    preferences: () => state.get().notify,
    matches: () => sources.matcher(pages),
    notify: () => sources.notifications.showAlertNotification(),
    sleep: () => Promise.resolve(),
  };
}

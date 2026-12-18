import type { Flag } from '../api/flags';
import { notifyClassOf, type NotifyPreferences, type SyncOutcome } from '../alerts/cache';

const retryAfterMs = 30_000;

export interface WakeDeps {
  /** Fetches the signed feed from the install cursor into the shared cache. */
  sync(): Promise<SyncOutcome>;
  /** The flags the last sync added, read from the shared cache. */
  fresh(): readonly Flag[];
  /** Which kinds of alert may raise a notification, as the person set them. */
  preferences(): NotifyPreferences;
  /**
   * Whether anything the last sync fetched concerns this install: the union filter, or any vault
   * flag. Runs in the core on the verified pages, so it needs no persona to be open.
   */
  matches(): Promise<boolean>;
  /** Posts the fixed notification. It takes no arguments, so nothing can leak into it. */
  notify(): Promise<void>;
  sleep(ms: number): Promise<void>;
}

/**
 * A push is only a trigger. The handler takes no payload at all, so nothing the push carried can steer it; the app fetches the signed feed
 * and decides for itself. A fetch that fails or does not verify posts nothing and is tried
 * once more.
 */
export async function handleWake(deps: WakeDeps): Promise<void> {
  let outcome = await deps.sync();
  if (outcome.kind === 'failed') {
    await deps.sleep(retryAfterMs);
    outcome = await deps.sync();
  }
  if (outcome.kind === 'failed') return;
  const preferences = deps.preferences();
  // The sync above has already kept every flag; a switched-off kind only stays quiet.
  const fresh = deps.fresh().filter((flag) => preferences[notifyClassOf(flag.kind)]);
  if (fresh.length === 0) return;
  if (await deps.matches()) await deps.notify();
}

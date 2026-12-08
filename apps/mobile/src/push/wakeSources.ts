import {
  nativeInstallStorage,
  nativeWakeMatcher,
  type NativeInstall,
} from '../alerts/installNative';
import type { NotificationsPort } from './port';
import type { WakeSources } from './wakeDeps';

export interface WakeSourceParts {
  fetch: WakeSources['fetch'];
  /** Null in a build without the native signer, which holds the cache and the filter. */
  native: NativeInstall | null;
  notifications: NotificationsPort | null;
}

/**
 * Ties the pieces of a background wake together. The cache, the filter and the salt belong to
 * the install and stay in the signer, so nothing here needs a persona or a PIN. A build that
 * lacks either half has nothing to decide with and stays quiet.
 */
export function createWakeSources(parts: WakeSourceParts): WakeSources | null {
  if (parts.native === null || parts.notifications === null) return null;
  return {
    fetch: parts.fetch,
    storage: nativeInstallStorage(parts.native),
    matcher: nativeWakeMatcher(parts.native),
    notifications: parts.notifications,
  };
}

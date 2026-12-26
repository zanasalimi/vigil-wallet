import type { Store } from '../store/store';
import {
  encodeInstallFlags,
  hydrateInstallFlags,
  type InstallFlags,
  type InstallStorage,
  type NotifyClass,
} from './cache';

/**
 * Turns one kind of notification on or off. The preference rides in the install cache, which the
 * background wake reads while the app is locked. It is read in from disk first so saving it never
 * writes an empty cache over the one a wake left. Alerts keep being evaluated either way; this
 * only decides whether the phone shows a notification.
 */
export async function setNotifyPreference(
  install: Store<InstallFlags>,
  storage: InstallStorage | null,
  kind: NotifyClass,
  on: boolean,
): Promise<void> {
  await hydrateInstallFlags(install, storage);
  const next: InstallFlags = { ...install.get(), notify: { ...install.get().notify, [kind]: on } };
  install.set(next);
  if (storage !== null) await storage.save(encodeInstallFlags(next));
}

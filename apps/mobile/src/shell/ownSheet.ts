/**
 * Android pauses the app while a share sheet the app opened is on top. That pause is the
 * user's own action on a screen they are looking at, so it should not drop the privacy
 * cover over it. The window is short so a real trip to the app switcher is still covered.
 */
const ownSheetMs = 1_500;

let openedAt = Number.NEGATIVE_INFINITY;

export function markOwnSheet(): void {
  openedAt = Date.now();
}

export function isOwnSheet(): boolean {
  return Date.now() - openedAt < ownSheetMs;
}

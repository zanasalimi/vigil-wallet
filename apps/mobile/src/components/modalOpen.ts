import { useSyncExternalStore } from 'react';

let open = 0;
const listeners = new Set<() => void>();

function publish() {
  listeners.forEach((listener) => {
    listener();
  });
}

/** A full-height sheet is showing. Returns the call that says it has gone. */
export function registerModal(): () => void {
  open += 1;
  publish();
  return () => {
    open -= 1;
    publish();
  };
}

/**
 * Whether a sheet covers the app. The screen under it stays mounted, and without this a screen
 * reader on Android still walks its rows and tab bar behind the sheet.
 */
export function useModalOpen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => open > 0,
  );
}

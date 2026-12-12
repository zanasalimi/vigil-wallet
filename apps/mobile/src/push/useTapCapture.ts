import { useEffect } from 'react';

import type { WakeEvents } from './port';
import type { TapInbox } from './tapInbox';

/**
 * Remembers that a notification was tapped, including the tap that launched the app. It runs
 * above the lock screen, so a tap is never lost while the phone is locked, and it records
 * nothing but the fact of the tap.
 */
export function useTapCapture(wakes: WakeEvents | null, inbox: TapInbox): void {
  useEffect(() => {
    if (wakes === null) return;
    let active = true;
    void wakes.launchedByTap().then((launched) => {
      if (active && launched) inbox.put();
    });
    const stop = wakes.onTap(() => {
      inbox.put();
    });
    return () => {
      active = false;
      stop();
    };
  }, [wakes, inbox]);
}

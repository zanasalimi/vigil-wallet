import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import type { FontWeight } from '../theme/fonts';

// One shared subscription, because every piece of text on screen reads this.
let enabled = false;
let started = false;
const listeners = new Set<() => void>();

function set(value: boolean): void {
  if (value === enabled) return;
  enabled = value;
  listeners.forEach((listener) => {
    listener();
  });
}

function start(): void {
  // Only iOS reports the Bold Text setting to apps; Android scales the system font instead.
  if (started || Platform.OS !== 'ios') return;
  started = true;
  AccessibilityInfo.isBoldTextEnabled()
    .then(set)
    .catch(() => undefined);
  AccessibilityInfo.addEventListener('boldTextChanged', set);
}

function subscribe(listener: () => void): () => void {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True while iOS Bold Text is on. Follows the setting live. */
export function useBoldText(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => enabled,
    () => false,
  );
}

/** One step heavier, capped at the heaviest weight Vigil ships. */
export function boldened(weight: FontWeight): FontWeight {
  return weight === '400' ? '500' : '600';
}

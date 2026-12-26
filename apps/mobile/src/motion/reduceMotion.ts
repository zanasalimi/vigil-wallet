import { AccessibilityInfo } from 'react-native';
import { makeMutable, type SharedValue } from 'react-native-reanimated';

// Reanimated's native module publishes the system setting before any JavaScript runs, so this
// is the one place a boot-time value can be read without waiting for a promise.
function systemValueAtBoot(): boolean {
  const flag = (globalThis as { _REANIMATED_IS_REDUCED_MOTION?: unknown })
    ._REANIMATED_IS_REDUCED_MOTION;
  return flag === true || flag === 1;
}

let current = systemValueAtBoot();
const listeners = new Set<() => void>();

/** The one source of truth for reduced motion, readable from worklets on the UI thread. */
export const reduceMotion: SharedValue<boolean> = makeMutable(current);

export function getReduceMotion(): boolean {
  return current;
}

export function setReduceMotion(value: boolean): void {
  if (value === current) return;
  current = value;
  reduceMotion.value = value;
  listeners.forEach((listener) => {
    listener();
  });
}

export function subscribeReduceMotion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The boot flag can lag a setting changed while the app was closed, so confirm it once and then
// follow the system for the life of the process.
AccessibilityInfo.isReduceMotionEnabled()
  .then(setReduceMotion)
  .catch(() => undefined);
AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion);

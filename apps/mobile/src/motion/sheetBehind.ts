import { makeMutable, type SharedValue } from 'react-native-reanimated';

/**
 * How open the sheet over the app is, from 0 closed to 1 at rest. The sheet writes it on the UI
 * thread and the screen underneath reads it, so on iOS the two move as one.
 */
export const sheetBehind: SharedValue<number> = makeMutable(0);

// The kit's iPhone frame has 58 pt corners; the screen behind a sheet rounds towards 72 percent of that.
const deviceCorner = 58;

/** What the kit does to the screen behind an iOS sheet: it shrinks, drops a little, dims and rounds. */
export function behindValues(open: number): {
  scale: number;
  translateY: number;
  brightness: number;
  radius: number;
} {
  'worklet';
  const p = Math.min(1, Math.max(0, open));
  return {
    scale: 1 - 0.07 * p,
    translateY: 14 * p,
    brightness: 1 - 0.4 * p,
    radius: p === 0 ? 0 : deviceCorner - deviceCorner * 0.28 * p,
  };
}

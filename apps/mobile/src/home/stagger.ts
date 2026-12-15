import { FadeInDown, ReduceMotion } from 'react-native-reanimated';

import { spring } from '../theme';

export const staggerMs = 45;
// Only the rows on the first screen need to trail in; the rest are below the fold.
export const staggerCap = 8;

export function rowDelayMs(index: number): number {
  return Math.min(index, staggerCap) * staggerMs;
}

const gentle = spring('gentle');

/** The entrance of a list row on the first load; later loads show rows at once. */
export function rowEntering(index: number) {
  return FadeInDown.delay(rowDelayMs(index))
    .springify()
    .stiffness(gentle.stiffness)
    .damping(gentle.damping)
    .mass(gentle.mass)
    .reduceMotion(ReduceMotion.System);
}

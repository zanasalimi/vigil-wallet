import {
  FadeInDown,
  ReduceMotion,
  withTiming,
  type LayoutAnimation,
} from 'react-native-reanimated';

import { reduceMotion } from '../motion/reduceMotion';
import { reducedMotionDuration, spring } from '../theme';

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

/** The kit fades a list out in 220 ms while the next one trails in over it. */
const leaveMs = 220;

/** A row that leaves because the list changed to another wallet's: it fades where it stands. */
export function rowLeaving(): LayoutAnimation {
  'worklet';
  return {
    initialValues: { opacity: 1 },
    animations: {
      opacity: withTiming(0, { duration: reduceMotion.value ? reducedMotionDuration : leaveMs }),
    },
  };
}

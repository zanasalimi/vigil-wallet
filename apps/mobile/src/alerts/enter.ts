import { withSpring, withTiming, type LayoutAnimation } from 'react-native-reanimated';

import { reduceMotion } from '../motion/reduceMotion';
import { reducedMotionDuration, spring } from '../theme';

/** Cards that appear when a segment is chosen settle up 8 points on the smooth spring, as the kit's list does. */
export const segmentRise = 8;
const fadeMs = 220;

export function segmentEnter(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 0, transform: [{ translateY: segmentRise }] },
    animations: {
      opacity: withTiming(1, { duration: fadeMs }),
      transform: [{ translateY: withSpring(0, spring('smooth')) }],
    },
  };
}

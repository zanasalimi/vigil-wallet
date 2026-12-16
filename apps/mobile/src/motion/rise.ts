import { withSpring, withTiming, type LayoutAnimation } from 'react-native-reanimated';

import { reducedMotionDuration, spring } from '../theme';
import { reduceMotion } from './reduceMotion';

/** How far a message or banner starts above its place, and how long its fade takes. */
export const riseDistance = 6;
export const riseFadeMs = 250;

/**
 * A line of status text or a banner appearing: it fades in and settles down into place on the
 * smooth spring, as the kit's meta lines and banner slots do. Reduced motion only fades.
 */
export function riseIn(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 0, transform: [{ translateY: -riseDistance }] },
    animations: {
      opacity: withTiming(1, { duration: riseFadeMs }),
      transform: [{ translateY: withSpring(0, spring('smooth')) }],
    },
  };
}

/** The way back out: it lifts and fades, while what is below closes up on the smooth spring. */
export function riseOut(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 1 },
      animations: { opacity: withTiming(0, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }] },
    animations: {
      opacity: withTiming(0, { duration: riseFadeMs }),
      transform: [{ translateY: withSpring(-riseDistance, spring('smooth')) }],
    },
  };
}

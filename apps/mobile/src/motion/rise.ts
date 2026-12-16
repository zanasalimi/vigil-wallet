import { withSpring, withTiming, type LayoutAnimation } from 'react-native-reanimated';

import { reducedMotionDuration, spring } from '../theme';
import { reduceMotion } from './reduceMotion';

/** How far a message or banner starts above its place, and how long its fade takes. */
export const riseDistance = 6;
export const riseFadeMs = 250;
/** The kit fades a morphing layer in 220 ms while it moves on the smooth spring. */
const morphFadeMs = 220;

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

/** How far a button's label or spinner travels when it swaps with another, and how much it scales. */
export const morphDistance = 10;
export const morphScale = 0.96;

/**
 * A button changing what it says or shows: the new layer rises 10 points into place while it
 * scales up from 96 percent, as the kit's morph buttons do. Reduced motion only fades.
 */
export function morphIn(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: {
      opacity: 0,
      transform: [{ translateY: morphDistance }, { scale: morphScale }],
    },
    animations: {
      opacity: withTiming(1, { duration: morphFadeMs }),
      transform: [
        { translateY: withSpring(0, spring('smooth')) },
        { scale: withSpring(1, spring('smooth')) },
      ],
    },
  };
}

/** The old layer lifts away the other way as the new one arrives. */
export function morphOut(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 1 },
      animations: { opacity: withTiming(0, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
    animations: {
      opacity: withTiming(0, { duration: morphFadeMs }),
      transform: [
        { translateY: withSpring(-morphDistance, spring('smooth')) },
        { scale: withSpring(morphScale, spring('smooth')) },
      ],
    },
  };
}

/** A menu opens from the control that asked for it: it grows from 92 percent while it fades in. */
export const popScale = 0.92;
const popFadeMs = 150;

export function popIn(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 0, transform: [{ scale: popScale }] },
    animations: {
      opacity: withTiming(1, { duration: popFadeMs }),
      transform: [{ scale: withSpring(1, spring('bouncy')) }],
    },
  };
}

export function popOut(): LayoutAnimation {
  'worklet';
  return {
    initialValues: { opacity: 1 },
    animations: {
      opacity: withTiming(0, { duration: reduceMotion.value ? reducedMotionDuration : popFadeMs }),
    },
  };
}

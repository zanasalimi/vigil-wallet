import { Platform } from 'react-native';
import {
  Easing,
  withDelay,
  withSpring,
  withTiming,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
  type LayoutAnimation,
} from 'react-native-reanimated';

import { reducedMotionDuration, spring, type SpringName } from '../theme';
import { reduceMotion } from './reduceMotion';

/** How far a message or banner starts above its place, and how long its fade takes. */
export const riseDistance = 6;
export const riseFadeMs = 250;
/**
 * The kit's name morph: the new name rises from 55 percent of a line below, the old one leaves 55 percent
 * above, both through a 5 point blur, and the old one is gone in 70 percent of the time.
 */
export const nameMorphTravel = 0.55;
export const nameMorphBlur = 5;
export const nameMorphLeaveShare = 0.7;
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

/**
 * A menu opens from the control that asked for it, as the kit's menu does. On Android it drops
 * down from 70 percent of its height on the smooth spring; on iOS it grows from 35 percent on the
 * bouncy one. Either way it closes on the snappy spring, and it is opaque well before it settles.
 */
export type PopPlatform = 'ios' | 'android';

export function popShape(platform: PopPlatform): {
  axis: 'scale' | 'scaleY';
  from: number;
  openSpring: SpringName;
  closeSpring: SpringName;
} {
  return platform === 'android'
    ? { axis: 'scaleY', from: 0.7, openSpring: 'smooth', closeSpring: 'snappy' }
    : { axis: 'scale', from: 0.35, openSpring: 'bouncy', closeSpring: 'snappy' };
}

/** The kit reaches full opacity at 62 percent of the spring, which is about this long. */
const popFadeMs = 100;
const shape = popShape(Platform.OS === 'android' ? 'android' : 'ios');

export function popIn(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 0, transform: [{ [shape.axis]: shape.from }] },
    animations: {
      opacity: withTiming(1, { duration: popFadeMs }),
      transform: [{ [shape.axis]: withSpring(1, spring(shape.openSpring)) }],
    },
  };
}

export function popOut(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 1 },
      animations: { opacity: withTiming(0, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 1, transform: [{ [shape.axis]: 1 }] },
    animations: {
      opacity: withTiming(0, { duration: popFadeMs }),
      transform: [{ [shape.axis]: withSpring(shape.from, spring(shape.closeSpring)) }],
    },
  };
}

/** A character that joins a number, such as the digit a balance gains, is 20 percent of its height off. */
const growSlide = 0.2;

/**
 * A character joining an odometer opens its own width from nothing on the smooth spring while it
 * fades in and slides 20 percent of its height from the direction the number moved, as the kit's does.
 */
export function growIn(direction: 1 | -1) {
  return (values: Pick<EntryAnimationsValues, 'targetWidth' | 'targetHeight'>): LayoutAnimation => {
    'worklet';
    if (reduceMotion.value) {
      return {
        initialValues: { opacity: 0 },
        animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
      };
    }
    return {
      initialValues: {
        width: 0,
        opacity: 0,
        transform: [{ translateY: values.targetHeight * growSlide * direction }],
      },
      animations: {
        width: withSpring(values.targetWidth, spring('smooth')),
        opacity: withTiming(1, { duration: riseFadeMs }),
        transform: [{ translateY: withSpring(0, spring('smooth')) }],
      },
    };
  };
}

/** A character leaving an odometer closes up to nothing on the same spring. */
export function shrinkOut(values: Pick<ExitAnimationsValues, 'currentWidth'>): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 1 },
      animations: { opacity: withTiming(0, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { width: values.currentWidth, opacity: 1 },
    animations: {
      width: withSpring(0, spring('smooth')),
      opacity: withTiming(0, { duration: riseFadeMs }),
    },
  };
}

/** The check that replaces a copy icon lands from 30 percent size and a tilt, as the kit's copy button does. */
export function stampIn(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 0, transform: [{ scale: 0.3 }, { rotate: '-30deg' }] },
    animations: {
      opacity: withTiming(1, { duration: popFadeMs }),
      transform: [
        { scale: withSpring(1, spring('bouncy')) },
        { rotate: withSpring('0deg', spring('bouncy')) },
      ],
    },
  };
}

/** A finished check's result slides in from this far to its left. */
export const slideDistance = 8;

export function slideIn(): LayoutAnimation {
  'worklet';
  if (reduceMotion.value) {
    return {
      initialValues: { opacity: 0 },
      animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
    };
  }
  return {
    initialValues: { opacity: 0, transform: [{ translateX: -slideDistance }] },
    animations: {
      opacity: withTiming(1, { duration: riseFadeMs }),
      transform: [{ translateX: withSpring(0, spring('smooth')) }],
    },
  };
}

/** Menu rows fade and rise from 6 points on the kit's ease-out curve, one after another. */
export const menuRowRise = 6;
export const menuRowMs = 320;
export const menuRowFirstDelayMs = 30;
export const menuRowStepMs = 25;

export function menuRowDelay(index: number): number {
  'worklet';
  return menuRowFirstDelayMs + index * menuRowStepMs;
}

export function menuRowIn(index: number) {
  return (): LayoutAnimation => {
    'worklet';
    // Reduced motion keeps the fade and drops the rise and the stagger.
    if (reduceMotion.value) {
      return {
        initialValues: { opacity: 0 },
        animations: { opacity: withTiming(1, { duration: reducedMotionDuration }) },
      };
    }
    const ease = Easing.bezier(0.22, 1, 0.36, 1);
    const timing = { duration: menuRowMs, easing: ease };
    return {
      initialValues: { opacity: 0, transform: [{ translateY: -menuRowRise }] },
      animations: {
        opacity: withDelay(menuRowDelay(index), withTiming(1, timing)),
        transform: [{ translateY: withDelay(menuRowDelay(index), withTiming(0, timing)) }],
      },
    };
  };
}

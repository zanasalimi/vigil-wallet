import { useCallback } from 'react';
import {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { reduceMotion } from '../motion/reduceMotion';
import { spring, type SpringName } from '../theme';
import type { IconName } from './Icon';

/**
 * Each action icon has its own small gesture, played once when it is tapped. A gesture is a set of
 * keyframes: `stops` are the points along the move, and every other list gives a value per stop.
 */
export interface IconGesture {
  stops: readonly number[];
  translateY?: readonly number[];
  rotate?: readonly number[];
  scale?: readonly number[];
  opacity?: readonly number[];
  /** Where it turns from, as a CSS-style origin. */
  origin?: string;
  /** A named spring, or a fixed-length curve for the two that fly out and back in. */
  drive: { spring: SpringName } | { ms: number; ease: readonly [number, number, number, number] };
}

export const iconGestures: Readonly<Partial<Record<IconName, IconGesture>>> = {
  send: {
    stops: [0, 0.38, 0.39, 1],
    translateY: [0, -7, 7, 0],
    opacity: [1, 0, 0, 1],
    drive: { ms: 520, ease: [0.3, 0.7, 0.2, 1] },
  },
  receive: {
    stops: [0, 0.38, 0.39, 1],
    translateY: [0, 7, -7, 0],
    opacity: [1, 0, 0, 1],
    drive: { ms: 520, ease: [0.3, 0.7, 0.2, 1] },
  },
  approvals: { stops: [0, 0.3, 1], scale: [1, 0.8, 1], drive: { spring: 'bouncy' } },
  vault: { stops: [0, 0.35, 1], rotate: [0, -12, 0], drive: { spring: 'jelly' } },
  scan: { stops: [0, 0.3, 1], scale: [1, 0.78, 1], drive: { spring: 'bouncy' } },
  bell: {
    stops: [0, 0.2, 0.4, 0.6, 0.8, 1],
    rotate: [0, 14, -12, 8, -4, 0],
    origin: '50% 8%',
    drive: { ms: 620, ease: [0, 0, 0.58, 1] },
  },
};

export interface GestureFrame {
  translateY: number;
  rotate: number;
  scale: number;
  opacity: number;
}

/** Where the icon is when the gesture is `progress` of the way through. A spring may pass 1. */
export function gestureAt(gesture: IconGesture, progress: number): GestureFrame {
  'worklet';
  const at = (values: readonly number[] | undefined, rest: number) =>
    values === undefined
      ? rest
      : interpolate(progress, [...gesture.stops], [...values], Extrapolation.EXTEND);
  return {
    translateY: at(gesture.translateY, 0),
    rotate: at(gesture.rotate, 0),
    scale: at(gesture.scale, 1),
    opacity: Math.min(Math.max(at(gesture.opacity, 1), 0), 1),
  };
}

const rest: IconGesture = { stops: [0, 1], drive: { ms: 0, ease: [0, 0, 1, 1] } };

/** The animated style for an icon's tap gesture, and the call that plays it. */
export function useIconMotion(icon: IconName) {
  const gesture = iconGestures[icon];
  const progress = useSharedValue(1);
  const style = useAnimatedStyle(() => {
    const frame = gestureAt(gesture ?? rest, progress.value);
    return {
      opacity: frame.opacity,
      transform: [
        { translateY: frame.translateY },
        { rotate: `${String(frame.rotate)}deg` },
        { scale: frame.scale },
      ],
    };
  });
  const play = useCallback(() => {
    if (gesture === undefined || reduceMotion.value) return;
    progress.value = 0;
    progress.value =
      'spring' in gesture.drive
        ? withSpring(1, spring(gesture.drive.spring))
        : withTiming(1, {
            duration: gesture.drive.ms,
            easing: Easing.bezier(...gesture.drive.ease),
          });
  }, [gesture, progress]);
  return { style, play, origin: gesture?.origin };
}

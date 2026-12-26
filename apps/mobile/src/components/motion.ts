import { useCallback } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { pressDepth } from '../motion/physics';
import { reduceMotion } from '../motion/reduceMotion';
import { reducedMotionDuration, spring, theme, type SpringName } from '../theme';
import { useReducedMotion } from './useReducedMotion';

/**
 * Moves a shared value to a target on a named spring, or cross-fades when motion is reduced. The
 * setting is read on the UI thread, so a change in system settings applies to the next move.
 */
export function settle(target: number, name: SpringName, velocity = 0): number {
  'worklet';
  return reduceMotion.value
    ? withTiming(target, { duration: reducedMotionDuration })
    : withSpring(target, { ...spring(name), velocity });
}

/**
 * Press physics: compress on `snappy` to a depth taken from the measured height, release on
 * `bouncy` so it overshoots a hair past 1. Reduced motion skips the scale.
 */
export function usePressPhysics({ soft = false }: { soft?: boolean } = {}) {
  const reduced = useReducedMotion();
  const height = useSharedValue(0);
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      height.value = event.nativeEvent.layout.height;
    },
    [height],
  );
  const pressIn = useCallback(() => {
    if (reduced) return;
    // Hold buttons always press shallow: the fill is the feedback, not the squash.
    const depth = soft ? theme.motion.press['scale-max'] : pressDepth(height.value);
    scale.value = withSpring(depth, spring('snappy'));
  }, [reduced, scale, height, soft]);
  const pressOut = useCallback(() => {
    if (!reduced) scale.value = withSpring(1, spring('bouncy'));
  }, [reduced, scale]);
  return { style, pressIn, pressOut, onLayout, reduced };
}

/** Speed of the sideways kick that starts a shake, in points per second. */
const shakeKick = -900;

/** Two frames at 60 fps: the whole of a reduced-motion "shake". */
const flashMs = 34;

/**
 * The kit's "no": a kick around rest on `shake-field`, so the target rattles and settles at zero.
 * Reduced motion swaps the movement for a two-frame flash in `flash`, which the caller maps to a
 * colour change; the error haptic is the caller's business.
 */
export function useShake() {
  const offset = useSharedValue(0);
  const flash = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }));
  const shake = useCallback(
    (velocity: number = shakeKick) => {
      if (reduceMotion.value) {
        flash.value = withSequence(
          withTiming(1, { duration: 0 }),
          withDelay(flashMs, withTiming(0, { duration: 0 })),
        );
        return;
      }
      offset.value = 0;
      offset.value = withSpring(0, { ...spring('shake-field'), velocity });
    },
    [offset, flash],
  );
  return { style, flash, shake };
}

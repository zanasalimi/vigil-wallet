import { useCallback } from 'react';
import { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { reducedMotionDuration, spring, theme, type SpringName } from '../theme';
import { useReducedMotion } from './useReducedMotion';

/** Moves a shared value to a target on a named spring, or cross-fades when motion is reduced. */
export function settle(target: number, name: SpringName, reduced: boolean): number {
  'worklet';
  return reduced
    ? withTiming(target, { duration: reducedMotionDuration })
    : withSpring(target, spring(name));
}

export type PressScale = 'small' | 'medium' | 'large';

// Smaller controls compress more, so large ones feel heavier (motion.md, press physics).
const pressScales: Readonly<Record<PressScale, number>> = {
  small: theme.motion.press['scale-min'],
  medium: (theme.motion.press['scale-min'] + theme.motion.press['scale-max']) / 2,
  large: theme.motion.press['scale-max'],
};

/** Press physics: compress on `snappy`, release on `bouncy`. Reduced motion skips the scale. */
export function usePressPhysics(size: PressScale) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const pressIn = useCallback(() => {
    if (!reduced) scale.value = settle(pressScales[size], 'snappy', false);
  }, [reduced, scale, size]);
  const pressOut = useCallback(() => {
    if (!reduced) scale.value = settle(1, 'bouncy', false);
  }, [reduced, scale]);
  return { style, pressIn, pressOut, reduced };
}

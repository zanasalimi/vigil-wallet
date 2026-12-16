import { tokens } from './tokens.generated';

// Components see semantic tokens only. The colour and font primitives stay inside this
// module so a screen cannot reach past the semantic layer to a raw palette value.
export const theme = {
  color: tokens.semantic,
  typography: tokens.typography,
  space: tokens.space,
  radius: tokens.radius,
  size: tokens.size,
  opacity: tokens.opacity,
  motion: {
    duration: tokens.motion.duration,
    easing: tokens.motion.easing,
    press: tokens.motion.press,
  },
} as const;

export type SpringName = keyof typeof tokens.motion.spring;

export interface SpringConfig {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
}

const springs: Readonly<Record<SpringName, SpringConfig>> = tokens.motion.spring;

/** Spring config for Reanimated's `withSpring`. */
export function spring(name: SpringName): SpringConfig {
  // Marked as a worklet so it can be called inside useAnimatedStyle and gesture callbacks.
  'worklet';
  return springs[name];
}

/** Length of the cross-fade that replaces every spring when the system asks for reduced motion. */
export const reducedMotionDuration: number = tokens.motion.duration.reduced;

export { scrimOpacity, shapes, surfaces } from './surfaces';

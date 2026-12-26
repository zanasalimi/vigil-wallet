import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { settle } from '../../components/motion';
import { useReducedMotion } from '../../components/useReducedMotion';
import { theme } from '../../theme';

export const scanBracketStates = ['looking', 'found', 'unusable'] as const;
export type ScanBracketState = (typeof scanBracketStates)[number];

/** Where the camera saw a code, in the same points as the frame is laid out in. */
export interface CodeBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the brackets move from their resting place: an offset of the centre and a scale. */
export interface BracketTarget {
  dx: number;
  dy: number;
  scale: number;
}

export interface ScanBracketsProps {
  state: ScanBracketState;
  /** Where the found code is; the corners jump onto it. Without it they stay put. */
  target?: BracketTarget | null;
}

// A code the camera reports as a speck or as the whole screen is a misread, not a place to jump to.
const minScale = 0.3;
const maxScale = 1.4;

/**
 * Turns the camera's bounds for a code into where the corners go, given the frame they rest in.
 * Returns null for bounds that are empty or implausible, so the corners stay in the frame.
 */
export function bracketTarget(bounds: CodeBounds, frame: CodeBounds): BracketTarget | null {
  const side = Math.max(bounds.width, bounds.height);
  if (!(side > 0) || !(frame.width > 0)) return null;
  const scale = side / frame.width;
  if (scale < minScale || scale > maxScale) return null;
  return {
    dx: bounds.x + bounds.width / 2 - (frame.x + frame.width / 2),
    dy: bounds.y + bounds.height / 2 - (frame.y + frame.height / 2),
    scale,
  };
}

const arm = theme.space['10'];
const stroke = theme.space['1'];
// The line sweeps 92 either side of the middle, the kit's travel inside a 240 frame.
const sweep = 92;
const breatheMs = 2400;
const sweepMs = 2200;

const tints: Readonly<Record<ScanBracketState, string>> = {
  looking: theme.color.text.primary,
  found: theme.color.status.safe,
  unusable: theme.color.status.warning,
};

/**
 * The four corners of the scan frame. While looking they breathe and a line sweeps; a hit turns
 * them green and they settle with a bounce, a code Vigil cannot use turns them amber. Reduced
 * motion keeps the colour change and drops the movement.
 */
export function ScanBrackets({ state, target = null }: ScanBracketsProps) {
  const reduced = useReducedMotion();
  const breathe = useSharedValue(1);
  const line = useSharedValue(-sweep);
  const pop = useSharedValue(1);
  const jumpX = useSharedValue(0);
  const jumpY = useSharedValue(0);
  const fit = useSharedValue(1);
  const looking = state === 'looking';

  useEffect(() => {
    if (!looking || reduced) {
      cancelAnimation(breathe);
      cancelAnimation(line);
      breathe.value = 1;
      line.value = -sweep;
      return;
    }
    breathe.value = withRepeat(
      withSequence(
        withTiming(1.025, { duration: breatheMs / 2, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: breatheMs / 2, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
    );
    line.value = withRepeat(
      withTiming(sweep, { duration: sweepMs, easing: Easing.bezier(0.45, 0, 0.55, 1) }),
      -1,
      true,
    );
  }, [looking, reduced, breathe, line]);

  useEffect(() => {
    if (state !== 'found') {
      pop.value = 1;
      return;
    }
    pop.value = reduced ? 1 : 1.06;
    pop.value = settle(1, 'bouncy');
  }, [state, reduced, pop]);

  useEffect(() => {
    // The jump is the only thing here that moves the frame across the screen, so it is the
    // first thing reduced motion drops; the corners still turn green where they are.
    if (state !== 'found' || target === null || reduced) {
      jumpX.value = 0;
      jumpY.value = 0;
      fit.value = 1;
      return;
    }
    jumpX.value = settle(target.dx, 'bouncy');
    jumpY.value = settle(target.dy, 'bouncy');
    fit.value = settle(target.scale, 'bouncy');
  }, [state, target, reduced, jumpX, jumpY, fit]);

  const frame = useAnimatedStyle(() => ({
    transform: [
      { translateX: jumpX.value },
      { translateY: jumpY.value },
      { scale: breathe.value * pop.value * fit.value },
    ],
  }));
  const sweepStyle = useAnimatedStyle(() => ({ transform: [{ translateY: line.value }] }));
  const border = { borderColor: tints[state] };
  return (
    <Animated.View style={[styles.frame, frame]} testID="scan-frame" pointerEvents="none">
      <View testID="scan-corner" style={[styles.corner, styles.topLeft, border]} />
      <View testID="scan-corner" style={[styles.corner, styles.topRight, border]} />
      <View testID="scan-corner" style={[styles.corner, styles.bottomLeft, border]} />
      <View testID="scan-corner" style={[styles.corner, styles.bottomRight, border]} />
      {looking && !reduced ? (
        <Animated.View testID="scan-line" style={[styles.line, sweepStyle]} />
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  frame: { width: theme.size['scan-frame'], height: theme.size['scan-frame'] },
  corner: { position: 'absolute', width: arm, height: arm, borderWidth: stroke },
  topLeft: {
    left: 0,
    top: 0,
    borderRightWidth: 0,
    borderBottomWidth: 0,
    borderTopLeftRadius: theme.radius.tile,
  },
  topRight: {
    right: 0,
    top: 0,
    borderLeftWidth: 0,
    borderBottomWidth: 0,
    borderTopRightRadius: theme.radius.tile,
  },
  bottomLeft: {
    left: 0,
    bottom: 0,
    borderRightWidth: 0,
    borderTopWidth: 0,
    borderBottomLeftRadius: theme.radius.tile,
  },
  bottomRight: {
    right: 0,
    bottom: 0,
    borderLeftWidth: 0,
    borderTopWidth: 0,
    borderBottomRightRadius: theme.radius.tile,
  },
  line: {
    position: 'absolute',
    left: theme.space['5'],
    right: theme.space['5'],
    top: theme.size['scan-frame'] / 2,
    height: theme.space['0.5'],
    borderRadius: theme.space['0.5'] / 2,
    backgroundColor: theme.color.text.primary,
    opacity: 0.7,
  },
});

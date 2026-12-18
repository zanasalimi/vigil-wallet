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

export interface ScanBracketsProps {
  state: ScanBracketState;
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
export function ScanBrackets({ state }: ScanBracketsProps) {
  const reduced = useReducedMotion();
  const breathe = useSharedValue(1);
  const line = useSharedValue(-sweep);
  const pop = useSharedValue(1);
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

  const frame = useAnimatedStyle(() => ({ transform: [{ scale: breathe.value * pop.value }] }));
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

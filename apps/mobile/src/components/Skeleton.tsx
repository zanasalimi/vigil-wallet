import { useEffect, useState } from 'react';
import { StyleSheet, View, type DimensionValue } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { theme } from '../theme';
import { skeletonDelayMs, skeletonPulseMs } from './metrics';
import { useReducedMotion } from './useReducedMotion';

export interface SkeletonProps {
  width: DimensionValue;
  height: number;
  radius?: keyof typeof theme.radius;
}

/**
 * A placeholder at the final size of what it stands in for. It stays invisible for the first
 * 150 ms so quick responses never flash it, but it holds its space from the start.
 */
export function Skeleton({ width, height, radius = 'xs' }: SkeletonProps) {
  const reduced = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const pulse = useSharedValue(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setVisible(true);
    }, skeletonDelayMs);
    return () => {
      clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!visible || reduced) {
      pulse.value = 0;
      return;
    }
    pulse.value = withRepeat(
      withTiming(1, { duration: skeletonPulseMs, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
  }, [visible, reduced, pulse]);

  const shimmer = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <View
      testID="skeleton"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.base,
        {
          width,
          height,
          borderRadius: theme.radius[radius],
          backgroundColor: theme.color.background['surface-1'],
          opacity: visible ? 1 : 0,
        },
      ]}
    >
      <Animated.View
        testID="skeleton-shimmer"
        style={[styles.shimmer, { backgroundColor: theme.color.background['surface-2'] }, shimmer]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  base: { overflow: 'hidden' },
  shimmer: StyleSheet.absoluteFill,
});

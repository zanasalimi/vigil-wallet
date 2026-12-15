import { useEffect, useState, type ReactNode } from 'react';
import { PixelRatio, StyleSheet, View, type DimensionValue } from 'react-native';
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

interface SkeletonBase {
  radius?: keyof typeof theme.radius;
}

export type SkeletonProps =
  | (SkeletonBase & { width: DimensionValue; height: number; text?: never })
  | (SkeletonBase & {
      /** The type token this line stands in for: the height is its line height at the user's text size. */
      text: keyof typeof theme.typography;
      /** Share of the available width the final text is expected to fill. */
      ratio?: number;
      width?: never;
      height?: never;
    });

/** Line height of a type token at the current system text size, so the swap to text never jumps. */
export function textSkeletonHeight(variant: keyof typeof theme.typography): number {
  return Math.ceil(theme.typography[variant].lineHeight * PixelRatio.getFontScale());
}

/**
 * A placeholder at the final size of what it stands in for. It stays invisible for the first
 * 150 ms so quick responses never flash it, but it holds its space from the start.
 */
export function Skeleton(props: SkeletonProps) {
  const { radius = 'xs' } = props;
  const height = props.text === undefined ? props.height : textSkeletonHeight(props.text);
  const width: DimensionValue =
    props.text === undefined ? props.width : `${String(Math.round((props.ratio ?? 1) * 100))}%`;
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
  group: { alignSelf: 'stretch', gap: theme.space['3'] },
});

export interface SkeletonGroupProps {
  children: ReactNode;
  /** What is loading, for example "Checking balances on 2 networks". */
  label?: string;
  testID?: string;
}

/** Wraps placeholders so a screen reader hears one busy "Loading" element instead of nothing. */
export function SkeletonGroup({ children, label = 'Loading', testID }: SkeletonGroupProps) {
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={label}
      accessibilityState={{ busy: true }}
      style={styles.group}
    >
      {children}
    </View>
  );
}

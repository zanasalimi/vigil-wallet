import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  PixelRatio,
  StyleSheet,
  View,
  type DimensionValue,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

import { theme } from '../theme';
import { skeletonDelayMs, skeletonSweepMs } from './metrics';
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

/** The light is a gradient three times the skeleton's width, so it can travel clear across. */
const sweepLayers = 3;

/**
 * Where the gradient sits for a sweep progress of 0 to 1: its right end starts on the skeleton's
 * left edge and its left end finishes on the skeleton's right edge, like the kit's moving
 * background position from 100% to -50%.
 */
export function sweepOffset(progress: number, width: number): number {
  'worklet';
  return (-2 + sweepLayers * progress) * width;
}

/** Line height of a type token at the current system text size, so the swap to text never jumps. */
export function textSkeletonHeight(variant: keyof typeof theme.typography): number {
  return Math.ceil(theme.typography[variant].lineHeight * PixelRatio.getFontScale());
}

/**
 * A placeholder at the final size of what it stands in for. It stays invisible for the first
 * 150 ms so quick responses never flash it, but it holds its space from the start.
 */
export function Skeleton(props: SkeletonProps) {
  const { radius = 'skeleton' } = props;
  const height = props.text === undefined ? props.height : textSkeletonHeight(props.text);
  const width: DimensionValue =
    props.text === undefined ? props.width : `${String(Math.round((props.ratio ?? 1) * 100))}%`;
  const reduced = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const gradientId = `sk${useId().replace(/\W/g, '')}`;
  const sweep = useSharedValue(0);
  const span = useSharedValue(0);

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
      cancelAnimation(sweep);
      sweep.value = 0;
      return;
    }
    sweep.value = withRepeat(
      withTiming(1, { duration: skeletonSweepMs, easing: Easing.linear }),
      -1,
      false,
    );
  }, [visible, reduced, sweep]);

  const shimmer = useAnimatedStyle(() => ({
    width: span.value * sweepLayers,
    transform: [{ translateX: sweepOffset(sweep.value, span.value) }],
  }));
  const onLayout = (event: LayoutChangeEvent) => {
    span.value = event.nativeEvent.layout.width;
  };

  return (
    <View
      testID="skeleton"
      onLayout={onLayout}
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
      {reduced ? null : (
        <Animated.View testID="skeleton-shimmer" style={[styles.shimmer, shimmer]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={theme.color.background['surface-1']} />
                <Stop offset="0.4" stopColor={theme.color.background['surface-2']} />
                <Stop offset="0.8" stopColor={theme.color.background['surface-1']} />
                <Stop offset="1" stopColor={theme.color.background['surface-1']} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
          </Svg>
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  base: { overflow: 'hidden' },
  shimmer: { bottom: 0, left: 0, position: 'absolute', top: 0 },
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

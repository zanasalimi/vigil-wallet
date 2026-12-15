import { useEffect, type ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay } from 'react-native-reanimated';

import { settle } from '../components/motion';
import { theme } from '../theme';

/** Where a page's content starts and how far apart each piece appears, ported from the kit. */
export const reveal = {
  lift: theme.space['3.5'],
  onboardingStart: 60,
  onboardingStep: 40,
  lockStart: 80,
  lockStep: 45,
} as const;

export interface RevealProps {
  /** Position in the stagger; the pieces of a page appear one after another. */
  index: number;
  children: ReactNode;
  /** Held back until true, for content that waits on another animation such as the splash. */
  revealed?: boolean;
  start?: number;
  step?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Content that rises into place on the smooth spring, with its own delay. Reduced motion fades. */
export function Reveal({
  index,
  children,
  revealed = true,
  start = reveal.onboardingStart,
  step = reveal.onboardingStep,
  style,
  testID,
}: RevealProps) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = revealed ? withDelay(start + index * step, settle(1, 'smooth')) : 0;
  }, [revealed, index, start, step]);
  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * reveal.lift }],
  }));
  return (
    <Animated.View style={[animated, style]} testID={testID}>
      {children}
    </Animated.View>
  );
}

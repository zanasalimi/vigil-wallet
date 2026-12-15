import { useEffect, type ReactNode } from 'react';
import Animated, { useAnimatedStyle, useSharedValue, withDelay } from 'react-native-reanimated';

import { theme } from '../theme';
import { settle } from './motion';

/** One step of a stagger, in milliseconds, as the kit draws it. */
export const staggerStepMs = 45;

export interface EnterProps {
  /** Position in the list; each step waits one stagger longer. */
  index?: number;
  children: ReactNode;
  testID?: string;
}

/** Fades and rises into place on `smooth`; with reduced motion it only cross-fades. */
export function Enter({ index = 0, children, testID }: EnterProps) {
  const shown = useSharedValue(0);
  useEffect(() => {
    shown.value = withDelay(index * staggerStepMs, settle(1, 'smooth'));
  }, [index, shown]);
  const style = useAnimatedStyle(() => ({
    opacity: shown.value,
    transform: [{ translateY: (1 - shown.value) * theme.space['2'] }],
  }));
  return (
    <Animated.View testID={testID} style={style}>
      {children}
    </Animated.View>
  );
}

import { useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { reduceMotion } from '../motion/reduceMotion';
import {
  pullArmedAt,
  pullHoldAt,
  pullIndicatorOpacity,
  pullIndicatorScale,
  pullOffset,
  pullShouldRefresh,
  pullTrack,
} from '../motion/pull';
import { reducedMotionDuration, spring } from '../theme';
import { GuardianMark } from './GuardianMark';
import { haptic } from './haptics';
import { pullIndicatorTop } from './metrics';

export interface PullToRefreshProps {
  /** True while the list is at its top; a pull only starts there, so a scroll is never taken over. */
  atTop: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  children: ReactNode;
}

/**
 * Pulling a list down at its top slides the whole page with a rubber band and wakes the eyes behind it.
 * Past the arm point a release starts the refresh, and the page rests with the eyes showing until it ends.
 */
export function PullToRefresh({ atTop, refreshing, onRefresh, children }: PullToRefreshProps) {
  const offset = useSharedValue(0);
  const start = useSharedValue(0);
  const armed = useSharedValue(false);
  // What the finger asked for; the refresh itself is `refreshing`, which only the owner of the data knows.
  const released = useSharedValue(false);
  const heldSince = useRef(0);

  const settle = (target: number) => {
    'worklet';
    return reduceMotion.value
      ? withTiming(target, { duration: reducedMotionDuration })
      : withSpring(target, spring('smooth'));
  };

  const pan = usePanGesture({
    enabled: atTop,
    activeOffsetY: 8,
    failOffsetY: -8,
    failOffsetX: [-24, 24],
    onActivate: () => {
      'worklet';
      start.value = offset.value;
      armed.value = false;
    },
    onUpdate: (event) => {
      'worklet';
      offset.value = pullOffset(event.translationY);
      const next = pullArmedAt(offset.value);
      if (next !== armed.value) {
        armed.value = next;
        if (next) scheduleOnRN(haptic, 'swipe-armed');
      }
    },
    onDeactivate: () => {
      'worklet';
      const refresh = pullShouldRefresh(offset.value);
      armed.value = false;
      released.value = refresh;
      offset.value = settle(refresh ? pullTrack.hold : 0);
      if (refresh) scheduleOnRN(onRefresh);
    },
  });

  // The page rests while the refresh runs, and for at least the kit's hold so a quick answer does not
  // flash the eyes; it goes back up once both are over.
  useEffect(() => {
    if (refreshing) {
      heldSince.current = Date.now();
      return;
    }
    if (!released.value) return;
    const wait = Math.max(0, pullTrack.minHoldMs - (Date.now() - heldSince.current));
    const timer = setTimeout(() => {
      released.value = false;
      offset.value = settle(pullHoldAt(false));
    }, wait);
    return () => {
      clearTimeout(timer);
    };
  }, [refreshing]);

  const content = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }));
  const eyes = useAnimatedStyle(() => ({
    opacity: pullIndicatorOpacity(offset.value),
    transform: [{ scale: pullIndicatorScale(offset.value) }],
  }));

  return (
    <View style={styles.clip}>
      <Animated.View
        pointerEvents="none"
        style={[styles.eyes, { top: pullIndicatorTop }, eyes]}
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
      >
        <GuardianMark size="sm" mood="scan" decorative />
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.content, content]}>{children}</Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  // The page slides over the tab bar's edge when pulled; the clip keeps it inside the screen.
  clip: { flex: 1, overflow: 'hidden' },
  content: { flex: 1 },
  eyes: { alignItems: 'center', left: 0, position: 'absolute', right: 0 },
});

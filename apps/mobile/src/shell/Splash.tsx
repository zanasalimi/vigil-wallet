import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '../components/AppText';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { useReducedMotion } from '../components/useReducedMotion';
import { lockCopy } from '../copy/lock';
import { spring, theme } from '../theme';
import { lockFaceSize, splashRise } from './lockMetrics';

/** Timeline of the hand-off, in milliseconds from the first frame, ported from the kit. */
export const splashTimeline = {
  blinkAt: 450,
  riseAt: 760,
  wordmarkFade: 260,
  /** The rise runs on `smooth`, which has settled well inside this. */
  riseSettle: 340,
  reducedFade: 150,
} as const;

const wordmarkBlur = 6;

export interface SplashProps {
  /** The next screen can be drawn. The mark never leaves before this, and never waits after it. */
  ready: boolean;
  /** The lock takes the mark into its face slot; any other screen simply takes over from it. */
  destination: 'lock' | 'other';
  /** The next screen's own pieces start to appear: they fade up with an 80 ms start, then 45 ms steps. */
  onReveal: () => void;
  /** The splash is finished; the next screen's own face takes over the slot. */
  onDone: () => void;
}

/**
 * The launch screen, the same canvas as the native one: the mark is centred, blinks once, rises into
 * the lock face's slot while the wordmark fades, and then leaves the lock screen under it. A touch
 * skips to the end; it never waits longer than it must.
 */
export function Splash({ ready, destination, onReveal, onDone }: SplashProps) {
  const reduced = useReducedMotion();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const size = lockFaceSize(height);
  const [blinks, setBlinks] = useState(0);
  const [clear, setClear] = useState(false);
  const rise = useSharedValue(0);
  const wordmark = useSharedValue(1);
  const fade = useSharedValue(reduced ? 0 : 1);
  const ended = useRef(false);
  const started = useRef(Date.now());
  const end = () => {
    if (ended.current) return;
    ended.current = true;
    onReveal();
    onDone();
  };

  useEffect(() => {
    if (reduced) fade.value = withTiming(1, { duration: splashTimeline.reducedFade });
    if (reduced || destination !== 'lock') return undefined;
    const blink = setTimeout(() => {
      setBlinks(1);
    }, splashTimeline.blinkAt);
    return () => {
      clearTimeout(blink);
    };
  }, [reduced, destination]);

  useEffect(() => {
    if (!ready) return undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const at = (ms: number, run: () => void) => {
      timers.push(setTimeout(run, ms));
    };
    if (reduced || destination !== 'lock') {
      onReveal();
      wordmark.value = withTiming(0, { duration: splashTimeline.reducedFade });
      at(splashTimeline.reducedFade, end);
    } else {
      const wait = Math.max(0, splashTimeline.riseAt - (Date.now() - started.current));
      at(wait, () => {
        setClear(true);
        onReveal();
        haptic('hold-tick');
        wordmark.value = withTiming(0, { duration: splashTimeline.wordmarkFade });
        rise.value = withSpring(splashRise(height, insets.top, size), spring('smooth'));
      });
      at(wait + splashTimeline.riseSettle, end);
    }
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [ready, reduced, destination]);

  const markStyle = useAnimatedStyle(() => ({
    opacity: fade.value,
    transform: [{ translateY: rise.value }],
  }));
  const wordStyle = useAnimatedStyle(() => ({
    opacity: wordmark.value,
    filter: wordmark.value < 1 ? [{ blur: (1 - wordmark.value) * wordmarkBlur }] : [],
  }));

  return (
    <Pressable
      testID="splash"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      onPress={end}
      style={[styles.fill, clear ? styles.clear : styles.canvas]}
    >
      <Animated.View style={[styles.mark, markStyle]}>
        <GuardianMark size={size} decorative blinkSignal={blinks} testID="splash-mark" />
      </Animated.View>
      <Animated.View
        style={[styles.word, { bottom: theme.space['10'] + theme.space['6'] }, wordStyle]}
      >
        <AppText variant="callout" weight="600" color="tertiary">
          {lockCopy.wordmark}
        </AppText>
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', zIndex: 30 },
  canvas: { backgroundColor: theme.color.background.canvas },
  clear: { backgroundColor: 'transparent' },
  mark: { alignItems: 'center', justifyContent: 'center' },
  word: { alignItems: 'center', left: 0, position: 'absolute', right: 0 },
});

import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { AppText } from '../../components/AppText';
import { Odometer, type CellStyle } from '../../components/Odometer';
import { useReducedMotion } from '../../components/useReducedMotion';
import { vaultTabCopy } from '../../copy/vaults';
import { theme } from '../../theme';

const text = vaultTabCopy.dashboard.queueCard;

/** One bar per hour of the usual two-day wait, as the kit draws it. */
export const tickCount = 48;

const pad = (n: number): string => String(n).padStart(2, '0');

/** Hours, minutes and seconds, so the card visibly counts down. */
export function unlockClock(seconds: number): string {
  const left = Math.max(0, Math.floor(seconds));
  const h = Math.floor(left / 3600);
  const m = Math.floor((left % 3600) / 60);
  return `${pad(h)}h ${pad(m)}m ${pad(left % 60)}s`;
}

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** Weekday and 24-hour time in the phone's zone, as the kit's "Mon 21:04". */
export function dayTime(unixSeconds: number): string {
  const d = new Date(unixSeconds * 1000);
  return `${days[d.getDay()] ?? ''} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * "Unlocks in" over the running h m s clock. The screen above refreshes every half minute, so the
 * seconds are counted here from the last value it handed down and re-based whenever it hands a new one.
 */
export function UnlockClock({ left: handed }: { left: number }) {
  const base = useRef({ handed, at: Date.now() });
  const [, tick] = useState(0);
  if (base.current.handed !== handed) base.current = { handed, at: Date.now() };
  useEffect(() => {
    const timer = setInterval(() => {
      tick((n) => n + 1);
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const left = Math.max(0, handed - Math.floor((Date.now() - base.current.at) / 1000));
  return (
    <View style={styles.time}>
      <AppText variant="callout" color="secondary">
        {text.unlocksIn}
      </AppText>
      <View testID="queue-clock">
        <Odometer
          text={unlockClock(left)}
          variant="display"
          tracking={-2}
          styleFor={unitStyle}
          flash={false}
        />
      </View>
    </View>
  );
}

export interface UnlockTicksProps {
  /** Seconds left; zero or less means every bar is filled. */
  left: number;
  /** The whole wait, seconds. */
  total: number;
  startLabel: string;
  endLabel: string;
}

/** The hour bars with when the wait began and when it ends underneath. */
export function UnlockTicks({ left, total, startLabel, endLabel }: UnlockTicksProps) {
  const elapsed = Math.min(1, Math.max(0, 1 - left / Math.max(1, total)));
  const done = Math.min(tickCount, Math.floor(elapsed * tickCount));
  const due = left <= 0;
  return (
    <>
      <View style={styles.ticks} accessible={false}>
        {Array.from({ length: tickCount }, (_, i) => {
          const state = i < done ? 'done' : i === done && !due ? 'now' : 'todo';
          return <Tick key={i} state={state} major={i % 6 === 0} />;
        })}
      </View>
      <View style={styles.ends}>
        <AppText variant="caption" color="tertiary">
          {startLabel}
        </AppText>
        <AppText variant="caption" color="tertiary">
          {endLabel}
        </AppText>
      </View>
    </>
  );
}

// h, m and s sit small and quiet beside the digits, as the kit sets them.
const unitStyle = (char: string): CellStyle =>
  /[hms]/.test(char)
    ? { color: 'tertiary', style: { fontSize: 18, lineHeight: 44, letterSpacing: 0 } }
    : {};

type TickState = 'done' | 'now' | 'todo';

// The current tick breathes so a quiet card still reads as alive; reduced motion holds it still.
function Tick({ state, major }: { state: TickState; major: boolean }) {
  const reduced = useReducedMotion();
  const level = useSharedValue(1);
  useEffect(() => {
    if (state !== 'now' || reduced) return;
    level.value = withRepeat(
      withTiming(0.45, { duration: 800, easing: Easing.inOut(Easing.ease) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(level);
      level.value = 1;
    };
  }, [state, reduced, level]);
  const pulse = useAnimatedStyle(() => ({ opacity: level.value }));
  return (
    <Animated.View
      testID={`queue-tick-${state}`}
      style={[
        styles.tick,
        major && styles.tickMajor,
        state === 'now' && styles.tickNow,
        state !== 'todo' && styles.tickFilled,
        pulse,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  time: { gap: theme.space['1'], marginTop: theme.space['6'] },
  ends: { flexDirection: 'row', justifyContent: 'space-between', marginTop: theme.space['2'] },
  ticks: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: 2,
    height: 18,
    marginTop: theme.space['4'],
  },
  tick: {
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: 2,
    flex: 1,
    height: 10,
  },
  tickMajor: { height: 14 },
  tickFilled: { backgroundColor: theme.color.status.warning },
  tickNow: { height: 18 },
});

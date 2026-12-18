import { useEffect } from 'react';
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
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { useReducedMotion } from '../../components/useReducedMotion';
import { TokenAvatar } from '../../components/TokenAvatar';
import { vaultTabCopy } from '../../copy/vaults';
import { formatTokenDetail } from '../../money/amount';
import { theme } from '../../theme';
import { coinLogo, networkLogoOf } from '../../tokens/logos';
import { vaultChainId } from '../network';
import type { QueuedWithdrawal } from '../types';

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

export interface QueueCardProps {
  entry: QueuedWithdrawal;
  symbol: string;
  decimals: number;
  networkName: string;
  delayHours: number;
  /** Unix seconds. */
  now: number;
  onRelease: (nonce: bigint) => void;
}

/** A withdrawal waiting out the vault delay: amount, route, countdown and progress ticks. */
export function QueueCard({
  entry,
  symbol,
  decimals,
  networkName,
  delayHours,
  now,
  onRelease,
}: QueueCardProps) {
  const left = entry.readyAt - now;
  const total = Math.max(1, delayHours * 3600);
  const elapsed = Math.min(1, Math.max(0, 1 - left / total));
  const done = Math.min(tickCount, Math.floor(elapsed * tickCount));
  const due = left <= 0;
  const logo = coinLogo(symbol);
  const networkLogo = networkLogoOf(vaultChainId);
  return (
    <View style={styles.card} testID={`queue-${String(entry.nonce)}`}>
      <View style={styles.head}>
        <TokenAvatar
          size="md"
          symbol={symbol}
          {...(logo === undefined ? {} : { logo })}
          {...(networkLogo === undefined ? {} : { networkLogo })}
        />
        <View style={styles.main}>
          <AppText variant="headline">{`Withdraw ${formatTokenDetail(entry.value, decimals)} ${symbol}`}</AppText>
          <AppText variant="callout" color="secondary">
            {text.route(networkName)}
          </AppText>
        </View>
        <Badge variant={due ? 'safe' : 'warning'} label={due ? text.ready : text.queued} />
      </View>
      {due ? (
        <View style={styles.release}>
          <Button
            label={vaultTabCopy.dashboard.release}
            variant="secondary"
            onPress={() => {
              onRelease(entry.nonce);
            }}
          />
        </View>
      ) : (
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
      )}
      <View style={styles.ticks} accessible={false}>
        {Array.from({ length: tickCount }, (_, i) => {
          const state = i < done ? 'done' : i === done && !due ? 'now' : 'todo';
          return <Tick key={i} state={state} major={i % 6 === 0} />;
        })}
      </View>
      <View style={styles.ends}>
        <AppText variant="caption" color="tertiary">
          {text.queuedAt(dayTime(entry.readyAt - total))}
        </AppText>
        <AppText variant="caption" color="tertiary">
          {dayTime(entry.readyAt)}
        </AppText>
      </View>
    </View>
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
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.xl,
    padding: theme.space['4'],
  },
  head: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  main: { flex: 1, gap: theme.space['0.5'] },
  time: { gap: theme.space['1'], marginTop: theme.space['6'] },
  release: { marginTop: theme.space['4'] },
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

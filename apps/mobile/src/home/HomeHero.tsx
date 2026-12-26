import { memo, useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AppText } from '../components/AppText';
import { Badge } from '../components/Badge';
import { BalanceText } from '../components/BalanceText';
import { ProgressLine } from '../components/ProgressLine';
import { heroTop } from '../components/metrics';
import { Skeleton, SkeletonGroup } from '../components/Skeleton';
import type { SlowOpPhase } from '../components/slowOp';
import { homeCopy } from '../copy/home';
import { theme } from '../theme';
import type { Hero } from './model';

export interface HomeHeroProps {
  /** Null until the first balances arrive. */
  hero: Hero | null;
  phase: SlowOpPhase;
  onKeepWaiting: () => void;
  onTryAgain: () => void;
  /** Compact height drops the change line and moves the pill into the header. */
  compact: boolean;
  /** The protection pill, when it sits under the balance. */
  pill: ReactNode;
  /** Names the wallet shown. When it changes, the new total rolls in without a gain or loss flash. */
  walletKey?: string;
  /** Reads the total aloud with the name of what it belongs to, as a vault does. */
  spoken?: (amount: string) => string;
}

function spokenChange(hero: Extract<Hero, { kind: 'usd' }>): string | null {
  if (hero.percent === null) return null;
  const size = hero.percent.replace(/^[+−-]/, '');
  return `${hero.deltaNegative ? 'down' : 'up'} ${size} today`;
}

/** The balance, what changed and how fresh it is, with the slow-load words under it. */
export const HomeHero = memo(function HomeHero({
  hero,
  phase,
  onKeepWaiting,
  onTryAgain,
  compact,
  pill,
  walletKey = '',
  spoken,
}: HomeHeroProps) {
  // A different wallet's total is not a gain or a loss. The key is compared during this render, so the
  // change that arrives with it is not flashed, and later refreshes of the same wallet are.
  const shownKey = useRef(walletKey);
  const flash = shownKey.current === walletKey;
  useEffect(() => {
    shownKey.current = walletKey;
  }, [walletKey]);
  const progress = (
    <ProgressLine
      phase={phase}
      words={homeCopy.slow.explain}
      stuckWords={homeCopy.slow.stuck}
      actions={[
        { label: homeCopy.slow.keepWaiting, onPress: onKeepWaiting },
        { label: homeCopy.slow.tryAgain, onPress: onTryAgain },
      ]}
      testID="home-progress"
    />
  );
  if (hero === null) {
    return (
      <View style={styles.hero} testID="home-balance">
        <SkeletonGroup label={homeCopy.loading.hero}>
          <Skeleton text="display-lg" ratio={0.6} radius="md" />
        </SkeletonGroup>
        {compact ? null : pill}
        {progress}
      </View>
    );
  }

  if (hero.kind === 'native') {
    return (
      <View style={styles.hero} testID="home-balance">
        <BalanceText
          text={hero.text}
          label={spoken === undefined ? hero.text : spoken(hero.text)}
          animated
          flash={flash}
        />
        <View style={styles.meta} testID="home-meta">
          <AppText variant="callout" color="secondary">
            {homeCopy.testFunds}
          </AppText>
          {compact ? null : pill}
          <View style={styles.keep} testID="test-mode-slot">
            <Badge variant="neutral" label={homeCopy.testModeChip} testID="test-mode-chip" />
          </View>
        </View>
        {progress}
      </View>
    );
  }

  const change = spokenChange(hero);
  const showDelta = !compact && hero.delta !== null && hero.percent !== null;
  return (
    <View style={styles.hero} testID="home-balance">
      {hero.total === null ? (
        <View accessible accessibilityRole="header" accessibilityLabel={homeCopy.pricesUnavailable}>
          <AppText variant="title-1" color="secondary">
            {homeCopy.pricesUnavailable}
          </AppText>
          <AppText variant="footnote" color="secondary">
            {homeCopy.pricesUnavailableNote}
          </AppText>
        </View>
      ) : (
        <View
          accessible
          accessibilityRole="header"
          accessibilityLabel={
            spoken === undefined ? homeCopy.heroLabel(hero.total, change) : spoken(hero.total)
          }
        >
          <BalanceText text={hero.total} animated flash={flash} />
        </View>
      )}
      <View style={styles.meta}>
        {showDelta ? (
          <Delta
            text={`${withoutSign(hero.delta)} (${withoutSign(hero.percent)})`}
            negative={hero.deltaNegative}
          />
        ) : null}
        {compact ? null : pill}
      </View>
      {hero.unpriced > 0 && hero.total !== null ? (
        <AppText variant="footnote" color="secondary">
          {homeCopy.unpriced(hero.unpriced)}
        </AppText>
      ) : null}
      {progress}
    </View>
  );
});

/** The arrow carries the direction, so the figures show size only. */
function withoutSign(value: string | null): string {
  return (value ?? '').replace(/^[+−-]/, '');
}

function Delta({ text, negative }: { text: string; negative: boolean }) {
  const color = negative ? theme.color.status.danger : theme.color.status.safe;
  return (
    <View style={styles.delta} testID="home-delta">
      {/* The arrow says the direction too, so colour is never the only signal. */}
      <Svg width={theme.space['2.5']} height={theme.space['2.5']} viewBox="0 0 10 10">
        <Path d={negative ? 'M0 2h10L5 9z' : 'M5 1l5 7H0z'} fill={color} />
      </Svg>
      <AppText variant="callout" style={[styles.money, { color }]}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { gap: theme.space['3'], paddingHorizontal: theme.space['0.5'], paddingTop: heroTop },
  meta: {
    alignItems: 'center',
    columnGap: theme.space['2.5'],
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: theme.space['2'],
  },
  // Beside the Offline pill the label would be squeezed to what is left of the row; it wraps instead.
  keep: { flexShrink: 0 },
  delta: { alignItems: 'center', flexDirection: 'row', gap: theme.space['1'] },
  money: { fontVariant: ['tabular-nums'] },
});

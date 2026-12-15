import { memo, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AppText } from '../components/AppText';
import { BalanceText } from '../components/BalanceText';
import { ProgressLine } from '../components/ProgressLine';
import { Skeleton, SkeletonGroup } from '../components/Skeleton';
import type { SlowOpPhase } from '../components/slowOp';
import { homeCopy } from '../copy/home';
import { theme } from '../theme';
import type { Hero } from './model';

export interface HomeHeroProps {
  /** Null until the first balances arrive. */
  hero: Hero | null;
  offline: boolean;
  /** "5 min ago", from the oldest read; null before any read. */
  age: string | null;
  phase: SlowOpPhase;
  onKeepWaiting: () => void;
  onTryAgain: () => void;
  /** Compact height drops the change line and moves the pill into the header. */
  compact: boolean;
  /** The protection pill, when it sits under the balance. */
  pill: ReactNode;
}

function spokenChange(hero: Extract<Hero, { kind: 'usd' }>): string | null {
  if (hero.percent === null) return null;
  const size = hero.percent.replace(/^[+−-]/, '');
  return `${hero.deltaNegative ? 'down' : 'up'} ${size} today`;
}

/** The balance, what changed and how fresh it is, with the slow-load words under it. */
export const HomeHero = memo(function HomeHero({
  hero,
  offline,
  age,
  phase,
  onKeepWaiting,
  onTryAgain,
  compact,
  pill,
}: HomeHeroProps) {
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
  const ageLine =
    age === null ? null : (
      <AppText variant="footnote" color="secondary" testID="home-updated">
        {offline ? homeCopy.offlineUpdated(age) : homeCopy.updated(age)}
      </AppText>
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
        <View style={styles.chip} testID="test-mode-chip">
          <AppText variant="caption" weight="600" style={styles.chipText}>
            {homeCopy.testModeChip}
          </AppText>
        </View>
        <BalanceText text={hero.text} animated />
        <AppText variant="footnote" color="secondary">
          {homeCopy.testFunds}
        </AppText>
        {compact ? null : pill}
        {ageLine}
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
          accessibilityLabel={homeCopy.heroLabel(hero.total, change)}
        >
          <BalanceText text={hero.total} animated />
        </View>
      )}
      <View style={styles.meta}>
        {showDelta ? (
          <Delta
            text={`${hero.delta ?? ''} (${hero.percent ?? ''})`}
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
      {ageLine}
      {progress}
    </View>
  );
});

function Delta({ text, negative }: { text: string; negative: boolean }) {
  const color = negative ? theme.color.status.danger : theme.color.status.safe;
  return (
    <View style={styles.delta} testID="home-delta">
      {/* The arrow and the sign say the direction too, so colour is never the only signal. */}
      <Svg width={theme.space['2.5']} height={theme.space['2.5']} viewBox="0 0 10 10">
        <Path d={negative ? 'M0 2h10L5 9z' : 'M5 1l5 7H0z'} fill={color} />
      </Svg>
      <AppText variant="subhead" style={{ color }}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  hero: { gap: theme.space['2.5'] },
  meta: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2.5'] },
  delta: { alignItems: 'center', flexDirection: 'row', gap: theme.space['1'] },
  chip: {
    alignSelf: 'flex-start',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    paddingHorizontal: theme.space['2.5'],
    paddingVertical: theme.space['0.5'],
  },
  chipText: { color: theme.color.status.info },
});

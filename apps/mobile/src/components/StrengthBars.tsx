import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import type { BackupScore } from '../../modules/signer';
import { backupPasswordCopy } from '../copy/backup';
import { theme } from '../theme';
import { MorphText } from './MorphText';
import { settle } from './motion';

const barCount = 4;
const barHeight = theme.space['1'];

function fillFor(score: BackupScore): string {
  if (score <= 1) return theme.color.status.danger;
  if (score === 2) return theme.color.status.warning;
  return theme.color.status.safe;
}

function Bar({ filled, color }: { filled: boolean; color: string }) {
  const fill = useSharedValue(filled ? 1 : 0);
  useEffect(() => {
    fill.value = settle(filled ? 1 : 0, 'gentle');
  }, [filled, fill]);
  const style = useAnimatedStyle(() => ({ opacity: fill.value }));
  return (
    <View style={styles.track} testID="strength-bar-track">
      <Animated.View
        testID={filled ? 'strength-bar-filled' : 'strength-bar-empty'}
        style={[styles.fill, { backgroundColor: color }, style]}
      />
    </View>
  );
}

export interface StrengthBarsProps {
  /** 0 to 4, reported by the native field; nothing about the password itself is known here. */
  score: BackupScore;
}

/** The four-bar meter and its words for a backup password, as the design draws them. */
export function StrengthBars({ score }: StrengthBarsProps) {
  const words = backupPasswordCopy.strength[score];
  const color = fillFor(score);
  return (
    <View style={styles.wrap} accessible accessibilityLabel={words} testID="strength-bars">
      <View style={styles.bars}>
        {Array.from({ length: barCount }, (_, index) => (
          <Bar key={index} filled={index < score} color={color} />
        ))}
      </View>
      <View testID="strength-label">
        <MorphText variant="footnote" color={score === 0 ? 'secondary' : 'primary'}>
          {words}
        </MorphText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: theme.space['2'] },
  bars: { flexDirection: 'row', gap: theme.space['1.5'] },
  track: {
    flex: 1,
    height: barHeight,
    borderRadius: theme.radius.full,
    backgroundColor: theme.color.background['surface-3'],
    overflow: 'hidden',
  },
  fill: { ...StyleSheet.absoluteFill },
});

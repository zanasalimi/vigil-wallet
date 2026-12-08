import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { settle } from '../components/motion';
import { useReducedMotion } from '../components/useReducedMotion';
import { copy } from '../copy/copy';
import { theme } from '../theme';

export interface StepProgressProps {
  /** How many segments are full, from 0 to `of`. */
  step: number;
  of: number;
}

function Segment({ full }: { full: boolean }) {
  const reduced = useReducedMotion();
  const fill = useAnimatedStyle(() => ({
    transform: [{ scaleX: settle(full ? 1 : 0, 'smooth', reduced) }],
  }));
  return (
    <View style={styles.segment}>
      <Animated.View
        testID={full ? 'step-progress-full' : 'step-progress-empty'}
        style={[styles.fill, fill]}
      />
    </View>
  );
}

/** A row of segments that fill as setup moves on. Position is also spoken, not only drawn. */
export function StepProgress({ step, of }: StepProgressProps) {
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={copy.onboarding.progress(step, of)}
      accessibilityValue={{ min: 0, max: of, now: step }}
      style={styles.row}
    >
      {Array.from({ length: of }, (_, index) => (
        <Segment key={index} full={index < step} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: theme.space['1.5'] },
  segment: {
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: theme.radius.full,
    flex: 1,
    height: theme.space['1'],
    overflow: 'hidden',
  },
  fill: {
    backgroundColor: theme.color.action.primary,
    borderRadius: theme.radius.full,
    height: '100%',
    transformOrigin: 'left',
    width: '100%',
  },
});

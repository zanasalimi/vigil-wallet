import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  interpolateColor,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import { theme } from '../theme';
import { settle } from './motion';

export const frameDotModes = ['showing', 'collected'] as const;
export type FrameDotMode = (typeof frameDotModes)[number];

export interface FrameDotsProps {
  total: number;
  /** `showing`: the one part on screen right now. `collected`: how many parts were read so far. */
  mode: FrameDotMode;
  /** The zero-based part on screen, or the number of parts read. */
  value: number;
  /** Spoken in place of the bars, which are drawn only. */
  label: string;
  testID?: string;
}

const idle = theme.color.background['surface-3'];
const lit: Record<FrameDotMode, string> = {
  showing: theme.color.text.primary,
  collected: theme.color.status.safe,
};

function Bar({ on, mode }: { on: boolean; mode: FrameDotMode }) {
  const progress = useSharedValue(on ? 1 : 0);
  useEffect(() => {
    progress.value = settle(on ? 1 : 0, 'smooth');
  }, [on, progress]);
  const style = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [idle, lit[mode]]),
  }));
  return <Animated.View style={[styles.bar, style]} />;
}

/**
 * The bars under a code that spans several parts: one lights as each part is shown, or each
 * lights as it is read. The count is also spoken, so the colour is never the only signal.
 */
export function FrameDots({ total, mode, value, label, testID = 'frame-dots' }: FrameDotsProps) {
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: total, now: mode === 'collected' ? value : value + 1 }}
      style={styles.row}
    >
      {Array.from({ length: total }, (_, index) => (
        <Bar key={index} mode={mode} on={mode === 'collected' ? index < value : index === value} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: theme.space['1.5'], justifyContent: 'center' },
  bar: {
    width: theme.size['frame-dot-width'],
    height: theme.space['1'],
    borderRadius: theme.radius.full,
  },
});

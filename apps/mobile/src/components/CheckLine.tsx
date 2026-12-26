import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { slideIn } from '../motion/rise';
import { theme } from '../theme';
import { AppText } from './AppText';
import { DotMatrix } from './DotMatrix';

export type CheckMark = 'ok' | 'warn';

const checkDotSize = 26;

export interface CheckLineProps {
  label: string;
  value: string;
  mark: CheckMark;
  /** The answer is known, so a screen reader hears it now. */
  resolved: boolean;
  /** Spoken in place of the answer until it is known. */
  pendingLabel: string;
  /** The line has had its turn on screen: its dots have become a tick or a mark. */
  landed: boolean;
}

/** A line of a checklist: dots that scan while it runs, then settle into a tick or a warning. */
export function CheckLine({ label, value, mark, resolved, pendingLabel, landed }: CheckLineProps) {
  const ink = !landed
    ? theme.color.text.primary
    : mark === 'ok'
      ? theme.color.status.safe
      : theme.color.status.warning;
  return (
    <View
      style={styles.check}
      accessible
      accessibilityLabel={`${label}, ${resolved ? value : pendingLabel}`}
    >
      <DotMatrix
        pattern={!landed ? 'scan' : mark === 'ok' ? 'check' : 'bang'}
        size={checkDotSize}
        color={ink}
        floor={0.15}
      />
      <AppText variant="item-title" color={landed ? 'primary' : 'tertiary'} style={styles.label}>
        {label}
      </AppText>
      {landed ? (
        <Animated.View entering={slideIn}>
          <AppText
            variant="subhead"
            color="secondary"
            style={mark === 'warn' ? { color: theme.color.status.warning } : undefined}
          >
            {value}
          </AppText>
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  check: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['touch-min-ios'],
  },
  label: { flex: 1 },
});

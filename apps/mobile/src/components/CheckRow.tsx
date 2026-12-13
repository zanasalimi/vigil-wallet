import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { minTouchTarget } from './metrics';

export const checkStates = ['pass', 'fail', 'loading'] as const;
export type CheckState = (typeof checkStates)[number];

const words: Record<CheckState, string> = { pass: 'Done', fail: 'Not yet', loading: 'Checking' };

export interface CheckRowProps {
  label: string;
  state: CheckState;
  testID?: string;
}

/** A line in a checklist. The state is written out and given an icon, so colour is never the signal. */
export function CheckRow({ label, state, testID }: CheckRowProps) {
  return (
    <View
      style={styles.row}
      accessible
      accessibilityLabel={label}
      accessibilityValue={{ text: words[state] }}
      testID={testID}
    >
      <Icon
        name={state === 'pass' ? 'check' : state === 'fail' ? 'close' : 'clock'}
        size={theme.size['icon-md']}
        color={state === 'pass' ? theme.color.text.primary : theme.color.text.secondary}
      />
      <AppText variant="body" style={styles.label}>
        {label}
      </AppText>
      <AppText variant="footnote" color="secondary">
        {words[state]}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['3'],
    minHeight: minTouchTarget(),
  },
  label: { flex: 1 },
});

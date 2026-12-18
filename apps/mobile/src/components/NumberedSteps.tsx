import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export interface NumberedStep {
  title: string;
  hint: string;
}

export interface NumberedStepsProps {
  steps: readonly NumberedStep[];
  testID?: string;
}

/** What to do, in order: a numbered disc, a short title and a line under it. */
export function NumberedSteps({ steps, testID }: NumberedStepsProps) {
  return (
    <View style={styles.list} testID={testID}>
      {steps.map((step, index) => (
        <View
          key={step.title}
          style={styles.row}
          accessible
          accessibilityLabel={`${String(index + 1)}. ${step.title}. ${step.hint}`}
        >
          <View style={styles.disc}>
            <AppText variant="subhead" weight="600" style={styles.number}>
              {String(index + 1)}
            </AppText>
          </View>
          <View style={styles.text}>
            <AppText variant="body" weight="600">
              {step.title}
            </AppText>
            <AppText variant="subhead" color="secondary" style={styles.hint}>
              {step.hint}
            </AppText>
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { alignSelf: 'stretch', marginTop: theme.space['4.5'] },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.space['3.5'],
    paddingVertical: theme.space['3'],
  },
  disc: {
    width: theme.space['8'],
    height: theme.space['8'],
    borderRadius: theme.space['4'],
    backgroundColor: theme.color.background['surface-2'],
    alignItems: 'center',
    justifyContent: 'center',
  },
  number: { fontVariant: ['tabular-nums'] },
  text: { flex: 1 },
  hint: { marginTop: theme.space['0.5'] },
});

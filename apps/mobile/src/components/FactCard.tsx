import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { monoScale, monoStyle } from '../theme/mono';
import { AppText } from './AppText';

export interface Fact {
  label: string;
  value: string;
  /** Contract and hash values read as code: fixed-width digits, no wrapping surprises. */
  mono?: boolean;
}

export interface FactCardProps {
  facts: readonly Fact[];
  testID?: string;
}

/** Grey label, value on the right: the kit's plain card of facts under a notice. */
export function FactCard({ facts, testID = 'fact-card' }: FactCardProps) {
  return (
    <View style={styles.card} testID={testID}>
      {facts.map((fact) => (
        <View
          key={fact.label}
          accessible
          accessibilityLabel={`${fact.label}, ${fact.value}`}
          style={styles.row}
        >
          <AppText variant="subhead" color="secondary">
            {fact.label}
          </AppText>
          <AppText
            variant="subhead"
            weight="500"
            style={[styles.value, fact.mono === true ? styles.mono : null]}
            selectable={false}
          >
            {fact.value}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['1.5'],
  },
  row: {
    alignItems: 'baseline',
    flexDirection: 'row',
    gap: theme.space['3'],
    justifyContent: 'space-between',
    paddingHorizontal: theme.space['1'],
    paddingVertical: theme.space['2'],
  },
  value: { flexShrink: 1, textAlign: 'right' },
  mono: monoStyle(theme.typography.subhead.fontSize * monoScale, '500'),
});

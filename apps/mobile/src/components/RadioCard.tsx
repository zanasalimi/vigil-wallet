import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';

export const radioCardStates = ['default', 'disabled'] as const;
export type RadioCardState = (typeof radioCardStates)[number];

export interface RadioCardProps {
  title: string;
  subtitle?: string;
  /** Right-aligned detail such as the exact cost. */
  value?: string;
  selected: boolean;
  onSelect: () => void;
  state?: RadioCardState;
  testID?: string;
}

/** A full-width choice that lifts to `surface-2` when selected. */
export function RadioCard({
  title,
  subtitle,
  value,
  selected,
  onSelect,
  state = 'default',
  testID = 'radio-card',
}: RadioCardProps) {
  const disabled = state === 'disabled';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={[title, subtitle, value].filter((part) => part !== undefined).join(', ')}
      accessibilityState={{ selected, checked: selected, disabled }}
      disabled={disabled}
      onPress={() => {
        haptic('selection');
        onSelect();
      }}
      style={[
        styles.card,
        {
          backgroundColor: selected
            ? theme.color.background['surface-2']
            : theme.color.background['surface-1'],
          borderColor: selected ? theme.color.action.primary : theme.color.border.hairline,
          opacity: disabled ? theme.opacity.disabled : 1,
        },
      ]}
    >
      <View style={styles.text}>
        <AppText variant="headline">{title}</AppText>
        {subtitle === undefined ? null : (
          <AppText variant="footnote" color="secondary">
            {subtitle}
          </AppText>
        )}
      </View>
      {value === undefined ? null : (
        <AppText variant="callout" weight="600">
          {value}
        </AppText>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    borderRadius: theme.radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['row-min'],
    padding: theme.space['4'],
  },
  text: { flex: 1, gap: theme.space['0.5'] },
});

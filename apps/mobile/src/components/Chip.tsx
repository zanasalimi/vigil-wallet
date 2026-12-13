import { Pressable, StyleSheet } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { hitSlopFor } from './metrics';

export const chipStates = ['default', 'pressed', 'disabled'] as const;
export type ChipState = (typeof chipStates)[number];

export interface ChipProps {
  label: string;
  selected: boolean;
  onPress?: () => void;
  /** Forces a state for previews; a live press shows the pressed treatment on its own. */
  state?: ChipState;
  testID?: string;
}

/** A selectable pill for filters and networks. Place chips in a `radiogroup` so the choice is announced as one of several. */
export function Chip({ label, selected, onPress, state = 'default', testID = 'chip' }: ChipProps) {
  const disabled = state === 'disabled';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ selected, checked: selected, disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(theme.size['button-sm'])}
      onPress={() => {
        haptic('selection');
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.chip,
        {
          backgroundColor: selected
            ? theme.color.action.primary
            : pressed || state === 'pressed'
              ? theme.color.background['surface-3']
              : theme.color.background['surface-2'],
          opacity: disabled ? theme.opacity.disabled : 1,
        },
      ]}
    >
      <AppText
        variant="subhead"
        weight="600"
        style={{ color: selected ? theme.color.action['on-primary'] : theme.color.text.secondary }}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    borderRadius: theme.radius.full,
    justifyContent: 'center',
    minHeight: theme.size['button-sm'],
    paddingHorizontal: theme.space['4'],
  },
});

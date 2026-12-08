import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { hitSlopFor } from './metrics';

export const checkboxStates = ['default', 'disabled', 'error'] as const;
export type CheckboxState = (typeof checkboxStates)[number];

export interface CheckboxProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  state?: CheckboxState;
  testID?: string;
}

/** A 26 point box with a drawn check. The label is part of the control, so the whole row taps. */
export function Checkbox({
  label,
  checked,
  onChange,
  state = 'default',
  testID = 'checkbox',
}: CheckboxProps) {
  const disabled = state === 'disabled';
  return (
    <Pressable
      testID={testID}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(theme.size.checkbox)}
      onPress={() => {
        haptic('selection');
        onChange(!checked);
      }}
      style={[styles.row, { opacity: disabled ? theme.opacity.disabled : 1 }]}
    >
      <View
        testID={`${testID}-box`}
        style={[
          styles.box,
          {
            backgroundColor: checked ? theme.color.action.primary : 'transparent',
            borderColor:
              state === 'error'
                ? theme.color.status.danger
                : checked
                  ? theme.color.action.primary
                  : theme.color.text.tertiary,
          },
        ]}
      >
        {checked ? (
          <Icon
            name="check"
            size={theme.size['icon-sm']}
            color={theme.color.action['on-primary']}
          />
        ) : null}
      </View>
      <AppText variant="callout" style={styles.label}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['touch-min-ios'],
  },
  box: {
    alignItems: 'center',
    borderRadius: theme.radius.xs,
    borderWidth: 2,
    height: theme.size.checkbox,
    justifyContent: 'center',
    width: theme.size.checkbox,
  },
  label: { flex: 1 },
});

import { Pressable, StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { minTouchTarget } from './metrics';

export const checkboxStates = ['default', 'disabled', 'error'] as const;
export type CheckboxState = (typeof checkboxStates)[number];

export interface CheckboxProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  state?: CheckboxState;
  /** Said in words beside a warning icon when the state is error, so red is never the only cue. */
  error?: string;
  testID?: string;
}

/** A 26 point box with a drawn check. The label is part of the control, so the whole row taps. */
export function Checkbox({
  label,
  checked,
  onChange,
  state = 'default',
  error = 'This is required.',
  testID = 'checkbox',
}: CheckboxProps) {
  const disabled = state === 'disabled';
  const failed = state === 'error';
  return (
    <View>
      <Pressable
        testID={testID}
        accessibilityRole="checkbox"
        accessibilityLabel={label}
        accessibilityHint={failed ? `Error: ${error}` : undefined}
        accessibilityState={{ checked, disabled }}
        disabled={disabled}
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
                    : theme.color.border.control,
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
      {failed ? (
        <View style={styles.error}>
          <Icon
            testID={`${testID}-error-icon`}
            name="warning"
            size={theme.size['icon-sm']}
            color={theme.color.status.danger}
          />
          <AppText variant="footnote" style={[styles.label, { color: theme.color.status.danger }]}>
            {error}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: minTouchTarget(),
  },
  error: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    paddingLeft: theme.size.checkbox + theme.space['3'],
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

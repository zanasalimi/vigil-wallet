import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSequence } from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { settle } from './motion';
import { shakeDistance } from './metrics';
import { useReducedMotion } from './useReducedMotion';

export const textFieldStates = ['default', 'focused', 'filled', 'error', 'disabled'] as const;
export type TextFieldState = (typeof textFieldStates)[number];

interface StateInput {
  disabled: boolean;
  error: string | undefined;
  focused: boolean;
  filled: boolean;
}

/** One visual state from the live inputs. Disabled and error outrank focus. */
export function resolveFieldState({
  disabled,
  error,
  focused,
  filled,
}: StateInput): TextFieldState {
  if (disabled) return 'disabled';
  if (error !== undefined) return 'error';
  if (focused) return 'focused';
  return filled ? 'filled' : 'default';
}

export interface TextFieldProps extends Pick<
  TextInputProps,
  | 'keyboardType'
  | 'autoCapitalize'
  | 'autoCorrect'
  | 'secureTextEntry'
  | 'returnKeyType'
  | 'onSubmitEditing'
> {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  helper?: string;
  error?: string;
  disabled?: boolean;
  /** Forces a state for previews. */
  state?: TextFieldState;
  /** Paste, scan and similar accessories on the right. */
  trailing?: ReactNode;
  testID?: string;
}

const borderColors: Readonly<Record<TextFieldState, string>> = {
  default: theme.color.border.hairline,
  filled: theme.color.border.hairline,
  disabled: theme.color.border.hairline,
  focused: theme.color.text.tertiary,
  error: theme.color.status.danger,
};

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  helper,
  error,
  disabled = false,
  state: forced,
  trailing,
  testID,
  ...inputProps
}: TextFieldProps) {
  const reduced = useReducedMotion();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const offset = useSharedValue(0);
  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }));
  const previousError = useRef(error);

  // A new error shakes the box once, then it settles. Reduced motion relies on the colour.
  useEffect(() => {
    const changed = error !== undefined && error !== previousError.current;
    previousError.current = error;
    if (!changed || reduced) return;
    offset.value = withSequence(
      settle(-shakeDistance, 'snappy', false),
      settle(shakeDistance, 'snappy', false),
      settle(0, 'bouncy', false),
    );
  }, [error, reduced, offset]);

  const state = forced ?? resolveFieldState({ disabled, error, focused, filled: value !== '' });
  const isDisabled = state === 'disabled';
  const message = state === 'error' ? error : helper;
  const showError = state === 'error' && error !== undefined;

  return (
    <View style={styles.container}>
      <AppText variant="footnote" color="secondary">
        {label}
      </AppText>
      <Animated.View style={shakeStyle}>
        <Pressable
          testID="text-field-box"
          accessible={false}
          disabled={isDisabled}
          onPress={() => input.current?.focus()}
          style={[
            styles.box,
            {
              borderColor: borderColors[state],
              backgroundColor: theme.color.background['surface-1'],
              opacity: isDisabled ? theme.opacity.disabled : 1,
            },
          ]}
        >
          <TextInput
            {...inputProps}
            ref={input}
            testID={testID}
            value={value}
            onChangeText={onChangeText}
            placeholder={placeholder}
            placeholderTextColor={theme.color.text.secondary}
            selectionColor={theme.color.text.primary}
            underlineColorAndroid="transparent"
            editable={!isDisabled}
            onFocus={() => {
              setFocused(true);
            }}
            onBlur={() => {
              setFocused(false);
            }}
            accessibilityLabel={label}
            accessibilityHint={
              message === undefined ? undefined : showError ? `Error: ${message}` : message
            }
            accessibilityState={{ disabled: isDisabled }}
            style={[styles.input, theme.typography.body, { color: theme.color.text.primary }]}
          />
          {trailing}
        </Pressable>
      </Animated.View>
      {message === undefined ? null : (
        <AppText
          variant="footnote"
          color="secondary"
          accessibilityLiveRegion="polite"
          style={showError ? { color: theme.color.status.danger } : null}
        >
          {message}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch', gap: theme.space['1.5'] },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['2'],
    minHeight: theme.size['field-min'],
    paddingHorizontal: theme.space['4'],
    borderRadius: theme.radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, minWidth: 0, paddingVertical: theme.space['3'] },
});

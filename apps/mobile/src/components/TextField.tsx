import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { theme } from '../theme';
import { liveRegion, useAnnounceChange } from './a11y';
import { AppText } from './AppText';
import { Icon } from './Icon';
import { haptic } from './haptics';
import { useShake } from './motion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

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
  | 'multiline'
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
  default: theme.color.border.control,
  filled: theme.color.border.control,
  disabled: theme.color.border.hairline,
  focused: theme.color.text.primary,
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
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const shaker = useShake();
  const flashStyle = useAnimatedStyle(() => ({
    backgroundColor:
      shaker.flash.value > 0
        ? theme.color.status['danger-bg']
        : theme.color.background['surface-1'],
  }));
  const previousError = useRef(error);

  // A new error rattles the box once on `shake-field` and taps the error haptic. Reduced motion
  // swaps the rattle for a two-frame flash; the red border and the words carry the rest.
  useEffect(() => {
    const changed = error !== undefined && error !== previousError.current;
    previousError.current = error;
    if (!changed) return;
    shaker.shake();
    haptic('error');
  }, [error, shaker]);

  const state = forced ?? resolveFieldState({ disabled, error, focused, filled: value !== '' });
  const isDisabled = state === 'disabled';
  const message = state === 'error' ? error : helper;
  const showError = state === 'error' && error !== undefined;
  useAnnounceChange(showError ? `Error: ${error}` : null);

  return (
    <View style={styles.container}>
      <AppText variant="subhead" color="secondary">
        {label}
      </AppText>
      <Animated.View style={shaker.style}>
        <AnimatedPressable
          testID="text-field-box"
          accessible={false}
          disabled={isDisabled}
          onPress={() => input.current?.focus()}
          style={[
            styles.box,
            {
              borderColor: borderColors[state],
              opacity: isDisabled ? theme.opacity.disabled : 1,
            },
            flashStyle,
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
        </AnimatedPressable>
      </Animated.View>
      {message === undefined ? null : (
        <View {...liveRegion('polite')} style={styles.message}>
          {showError ? (
            <Icon
              testID="text-field-error-icon"
              name="warning"
              size={theme.size['icon-sm']}
              color={theme.color.status.danger}
            />
          ) : null}
          <AppText
            variant={showError ? 'callout' : 'footnote'}
            color="secondary"
            style={[styles.messageText, showError ? { color: theme.color.status.danger } : null]}
          >
            {message}
          </AppText>
        </View>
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
  message: { flexDirection: 'row', alignItems: 'center', gap: theme.space['1.5'] },
  messageText: { flex: 1 },
  input: { flex: 1, minWidth: 0, paddingVertical: theme.space['3'] },
});

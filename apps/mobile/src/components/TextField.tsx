import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputContentSizeChangeEvent,
  type TextInputProps,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import { riseIn, riseOut } from '../motion/rise';
import { theme } from '../theme';
import { liveRegion, useAnnounceChange } from './a11y';
import { AppText, useTextStyle } from './AppText';
import { Icon, type IconName } from './Icon';
import { haptic } from './haptics';
import { hitSlopFor } from './metrics';
import { usePressPhysics, useShake } from './motion';
import { useReducedMotion } from './useReducedMotion';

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
  | 'selectTextOnFocus'
> {
  /** Names the field for a screen reader. It is also what the empty field shows, unless `placeholder` says otherwise. */
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  /** Drawn at the start of the field, such as a magnifier on a search field. */
  icon?: IconName;
  helper?: string;
  error?: string;
  disabled?: boolean;
  /** Forces a state for previews. */
  state?: TextFieldState;
  /** Paste, scan and similar accessories on the right. */
  trailing?: ReactNode;
  /**
   * While the field is not being edited, draws a long value on one line cut with an ellipsis so
   * its start stays readable. A text input alone would show the end of it, scrolled.
   */
  ellipsizeIdle?: boolean;
  testID?: string;
}

// The kit's field is a pill with no outline: it lifts one surface when focused, and an error is a
// red ring on a red tint. The ring is always laid out, transparent, so an error never shifts the text.
const fieldFills: Readonly<Record<TextFieldState, string>> = {
  default: theme.color.background['surface-1'],
  filled: theme.color.background['surface-1'],
  disabled: theme.color.background['surface-1'],
  focused: theme.color.background['surface-2'],
  error: theme.color.status['danger-bg'],
};
const ringWidth = 1.5;
const ringColors: Readonly<Record<TextFieldState, string>> = {
  default: 'transparent',
  filled: 'transparent',
  disabled: 'transparent',
  focused: 'transparent',
  error: theme.color.status.danger,
};

/** The fill and ring ease between states like the kit's 200 ms colour transition. */
export function fieldTransition(reduced: boolean) {
  return {
    transitionProperty: ['backgroundColor', 'borderColor'],
    transitionDuration: reduced ? 0 : theme.motion.duration.crossfade,
  } as const;
}

export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  icon,
  helper,
  error,
  disabled = false,
  state: forced,
  trailing,
  ellipsizeIdle = false,
  testID,
  ...inputProps
}: TextFieldProps) {
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const reduced = useReducedMotion();
  const [focused, setFocused] = useState(false);
  const shaker = useShake();
  const inputText = useTextStyle('headline', 'primary', '400');
  const flashStyle = useAnimatedStyle(() => ({ opacity: shaker.flash.value }));
  const previousError = useRef(error);

  // A new error rattles the box once on `shake-field` and taps the error haptic. Reduced motion
  // swaps the rattle for a two-frame flash; the red ring and the words carry the rest.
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
  const multiline = inputProps.multiline === true;
  // A multiline input that scrolls draws the system scrollbar at its edge, so it grows to its text instead.
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const cutShort = ellipsizeIdle && !focused && !multiline && value !== '';

  return (
    <View style={styles.container}>
      <Animated.View style={shaker.style}>
        <AnimatedPressable
          testID="text-field-box"
          accessible={false}
          disabled={isDisabled}
          onPress={() => input.current?.focus()}
          style={[
            styles.box,
            {
              borderRadius: multiline ? theme.radius.tile : theme.radius.full,
              backgroundColor: fieldFills[state],
              borderColor: ringColors[state],
              opacity: isDisabled ? theme.opacity.disabled : 1,
              ...fieldTransition(reduced),
            },
          ]}
        >
          <Animated.View
            testID="text-field-flash"
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              { backgroundColor: theme.color.status['danger-bg'] },
              flashStyle,
            ]}
          />
          {icon === undefined ? null : (
            <Icon name={icon} size={theme.size['icon-field']} color={theme.color.text.tertiary} />
          )}
          <View style={styles.inputSlot}>
            <TextInput
              {...inputProps}
              {...(multiline
                ? {
                    scrollEnabled: false,
                    onContentSizeChange: (event: TextInputContentSizeChangeEvent) => {
                      setContentHeight(event.nativeEvent.contentSize.height);
                    },
                  }
                : {})}
              ref={input}
              testID={testID}
              value={value}
              onChangeText={onChangeText}
              placeholder={placeholder ?? label}
              placeholderTextColor={theme.color.text.tertiary}
              selectionColor={theme.color.text.primary}
              cursorColor={theme.color.text.primary}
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
              style={[
                styles.input,
                inputText,
                multiline && contentHeight !== null
                  ? { height: contentHeight + theme.space['3'] * 2 }
                  : null,
                cutShort ? styles.hiddenText : null,
              ]}
            />
            {cutShort ? (
              <View pointerEvents="none" style={styles.idleSlot}>
                <AppText
                  testID="text-field-idle"
                  variant="headline"
                  weight="400"
                  numberOfLines={1}
                  ellipsizeMode="tail"
                  importantForAccessibility="no-hide-descendants"
                  accessibilityElementsHidden
                >
                  {value}
                </AppText>
              </View>
            ) : null}
          </View>
          {trailing}
        </AnimatedPressable>
      </Animated.View>
      {message === undefined ? null : (
        <Animated.View
          entering={riseIn}
          exiting={riseOut}
          {...liveRegion('polite')}
          style={styles.message}
        >
          {showError ? (
            <Icon
              testID="text-field-error-icon"
              name="alert"
              size={theme.size['icon-sm']}
              color={theme.color.status.danger}
            />
          ) : null}
          <AppText
            variant="detail"
            weight="500"
            color="tertiary"
            style={[styles.messageText, showError ? { color: theme.color.status.danger } : null]}
          >
            {message}
          </AppText>
        </Animated.View>
      )}
    </View>
  );
}

export interface FieldButtonProps {
  label: string;
  onPress: () => void;
  /** Drawn before the label, such as a clipboard on Paste. */
  icon?: IconName;
  disabled?: boolean;
  testID?: string;
}

const fieldButtonHeight = 42;

/**
 * The small pill at the end of a field: Paste, Scan. It is a button of its own, so it keeps its
 * own name for a screen reader and its own press feedback.
 */
export function FieldButton({
  label,
  onPress,
  icon,
  disabled = false,
  testID = 'field-button',
}: FieldButtonProps) {
  const physics = usePressPhysics();
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(fieldButtonHeight)}
      onPress={() => {
        haptic('selection');
        onPress();
      }}
      onLayout={physics.onLayout}
      onPressIn={physics.pressIn}
      onPressOut={physics.pressOut}
      style={[
        styles.fieldButton,
        disabled ? { opacity: theme.opacity.disabled } : null,
        physics.style,
      ]}
    >
      {icon === undefined ? null : (
        <Icon name={icon} size={theme.size['icon-sm']} color={theme.color.text.primary} />
      )}
      <AppText variant="subhead" weight="600" importantForAccessibility="no">
        {label}
      </AppText>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch' },
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['2.5'],
    minHeight: theme.size['field-pill'],
    paddingLeft: theme.space['5'] - ringWidth,
    paddingRight: theme.space['2'] - ringWidth,
    borderWidth: ringWidth,
    overflow: 'hidden',
  },
  inputSlot: { flex: 1, minWidth: 0, justifyContent: 'center' },
  input: { minWidth: 0, paddingVertical: theme.space['3'] },
  // Colour alone left a faint copy of the scrolled end of the value on Android, drawn under the cut-off line.
  hiddenText: { color: 'transparent', opacity: 0 },
  // Sits over the input, which keeps the touch and the caret but draws nothing while idle.
  idleSlot: { ...StyleSheet.absoluteFill, justifyContent: 'center' },
  message: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space['1.5'],
    paddingTop: theme.space['2'],
    paddingHorizontal: theme.space['1.5'],
  },
  messageText: { flex: 1 },
  fieldButton: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['1.5'],
    height: fieldButtonHeight,
    justifyContent: 'center',
    paddingHorizontal: theme.space['3.5'],
  },
});

import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { reduceMotion } from '../motion/reduceMotion';
import { morphDistance, morphScale } from '../motion/rise';
import { theme } from '../theme';
import { AppText, type TextVariant } from './AppText';
import { haptic } from './haptics';
import { hitSlopFor } from './metrics';
import { MorphText } from './MorphText';
import { settle, usePressPhysics } from './motion';
import { Spinner } from './Spinner';

export const buttonVariants = [
  'primary',
  'secondary',
  'ghost',
  'ghost-destructive',
  'destructive',
  'destructive-soft',
  'cancel',
  'confirm',
] as const;
export const buttonSizes = ['lg', 'md', 'sm'] as const;
export const buttonStates = ['default', 'pressed', 'disabled', 'loading'] as const;

export type ButtonVariant = (typeof buttonVariants)[number];
export type ButtonSize = (typeof buttonSizes)[number];
export type ButtonState = (typeof buttonStates)[number];

/**
 * While a slow action runs, the button that started it spins and the rest wait, so a second tap
 * cannot send the same request again.
 */
export function actionState(busy: boolean, started: boolean): ButtonState {
  if (!busy) return 'default';
  return started ? 'loading' : 'disabled';
}

export interface ButtonProps {
  label: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Forces a state for previews; a live press shows the pressed treatment on its own. */
  state?: ButtonState;
  /** `fill` shares a row equally with its siblings, which then end up the same height. */
  width?: 'full' | 'auto' | 'fill';
  icon?: ReactNode;
  /** Two buttons side by side take less padding, so a pair fits the width. */
  compact?: boolean;
  hint?: string;
  /** Why the button is disabled, shown under it when the cause is not obvious. */
  reason?: string;
  testID?: string;
}

export interface Colors {
  background: string;
  foreground: string;
  /** Background while pressed; null means the control dims instead. */
  pressedBackground: string | null;
}

export const buttonColors: Readonly<Record<ButtonVariant, Colors>> = {
  primary: {
    background: theme.color.action.primary,
    foreground: theme.color.action['on-primary'],
    pressedBackground: null,
  },
  secondary: {
    background: theme.color.action.secondary,
    foreground: theme.color.action['on-secondary'],
    pressedBackground: theme.color.background['surface-3'],
  },
  ghost: {
    background: 'transparent',
    foreground: theme.color.text.secondary,
    pressedBackground: theme.color.background['surface-1'],
  },
  // The quiet way to a destructive choice that must not weigh as much as the main action.
  'ghost-destructive': {
    background: 'transparent',
    foreground: theme.color.status.danger,
    pressedBackground: theme.color.background['surface-1'],
  },
  destructive: {
    background: theme.color.action.destructive,
    foreground: theme.color.action['on-destructive'],
    pressedBackground: null,
  },
  'destructive-soft': {
    background: theme.color.status['danger-bg'],
    foreground: theme.color.status.danger,
    pressedBackground: null,
  },
  // The kit's Cancel on a pending send: a dark pill with red words, not a red wash.
  cancel: {
    background: theme.color.background['surface-2'],
    foreground: theme.color.status.danger,
    pressedBackground: theme.color.background['surface-3'],
  },
  confirm: {
    background: theme.color.action.confirm,
    foreground: theme.color.action['on-confirm'],
    pressedBackground: null,
  },
};

interface Metrics {
  height: number;
  paddingX: number;
  gap: number;
  type: TextVariant;
}

const metrics: Readonly<Record<ButtonSize, Metrics>> = {
  lg: {
    height: theme.size['button-lg'],
    paddingX: theme.space['6'],
    gap: theme.space['2'],
    type: 'headline',
  },
  md: {
    height: theme.size['button-md'],
    paddingX: theme.space['5'],
    gap: theme.space['2'],
    type: 'body',
  },
  sm: {
    height: theme.size['button-sm'],
    paddingX: theme.space['4'],
    gap: theme.space['1.5'],
    type: 'subhead',
  },
};

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/**
 * The label and the spinner trade places like the kit's morph button: the one leaving lifts 10
 * points and shrinks to 96 percent, the one arriving rises from below. `away` is how far the layer
 * is from showing, and `sign` which way it travels (+1 up and out, -1 up from below).
 */
function swapStyle(away: number, sign: 1 | -1) {
  'worklet';
  if (reduceMotion.value) return { opacity: 1 - away };
  return {
    opacity: 1 - away,
    transform: [
      { translateY: -sign * away * morphDistance },
      { scale: 1 - away * (1 - morphScale) },
    ],
  };
}

// The spring is done well inside this, and the spinner stops drawing when it is over.
const swapSettleMs = 700;

function useSpinnerSwap(busy: boolean) {
  const [spinning, setSpinning] = useState(busy);
  const swap = useSharedValue(busy ? 1 : 0);
  useEffect(() => {
    if (busy) {
      setSpinning(true);
      swap.value = settle(1, 'smooth');
      return;
    }
    swap.value = settle(0, 'smooth');
    const timer = setTimeout(() => {
      setSpinning(false);
    }, swapSettleMs);
    return () => {
      clearTimeout(timer);
    };
  }, [busy, swap]);
  return { spinning, swap };
}

function Icon({ glyph, color }: { glyph: string; color?: string }) {
  return (
    <AppText
      importantForAccessibility="no"
      accessibilityElementsHidden
      style={color === undefined ? null : { color }}
    >
      {glyph}
    </AppText>
  );
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'lg',
  state = 'default',
  width = 'full',
  icon,
  compact = false,
  hint,
  reason,
  testID,
}: ButtonProps) {
  const [livePressed, setLivePressed] = useState(false);
  const physics = usePressPhysics();
  const busy = state === 'loading';
  const { spinning, swap } = useSpinnerSwap(busy);
  const labelSwap = useAnimatedStyle(() => swapStyle(swap.value, 1));
  const spinnerSwap = useAnimatedStyle(() => swapStyle(1 - swap.value, -1));
  const { height, gap, type } = metrics[size];
  const paddingX = compact ? theme.space['4'] : metrics[size].paddingX;
  const palette = buttonColors[variant];

  const inert = state === 'disabled' || state === 'loading';
  const pressed = !inert && (state === 'pressed' || livePressed);
  const background =
    pressed && palette.pressedBackground !== null ? palette.pressedBackground : palette.background;
  const showReason = state === 'disabled' && reason !== undefined;
  // The kit dims the primary plate alone, so its black label stays black instead of fading with it.
  const dimsPlate = state === 'disabled' && variant === 'primary';

  function handlePress() {
    if (inert) return;
    if (variant === 'primary') haptic('primary-press');
    onPress?.();
  }

  const button = (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint ?? (showReason ? reason : undefined)}
      accessibilityState={{ disabled: inert, busy: state === 'loading' }}
      disabled={inert}
      hitSlop={hitSlopFor(height)}
      onPress={handlePress}
      onLayout={physics.onLayout}
      onPressIn={() => {
        setLivePressed(true);
        physics.pressIn();
      }}
      onPressOut={() => {
        setLivePressed(false);
        physics.pressOut();
      }}
      style={[
        styles.base,
        {
          // A minimum, so a larger system font grows the button instead of clipping its text.
          minHeight: height,
          borderRadius: height / 2,
          paddingHorizontal: paddingX,
          gap,
          backgroundColor: dimsPlate ? 'transparent' : background,
          alignSelf: width === 'auto' ? 'flex-start' : 'stretch',
          opacity: state === 'disabled' && !dimsPlate ? theme.opacity.disabled : 1,
        },
        width === 'fill' ? styles.fill : null,
        physics.style,
      ]}
    >
      {dimsPlate ? (
        <View
          testID="button-plate"
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: background,
              borderRadius: height / 2,
              opacity: theme.opacity.disabled,
            },
          ]}
        />
      ) : null}
      {icon}
      <Animated.View testID="button-label" style={[styles.label, labelSwap]}>
        <MorphText
          variant={type}
          weight="600"
          style={{ color: palette.foreground, textAlign: 'center' }}
        >
          {label}
        </MorphText>
      </Animated.View>
      {spinning ? (
        <Animated.View style={[styles.spinner, spinnerSwap]} pointerEvents="none">
          <Spinner testID="button-spinner" color={palette.foreground} />
        </Animated.View>
      ) : null}
    </AnimatedPressable>
  );

  if (!showReason) return button;
  return (
    <View style={[styles.reasoned, width === 'auto' ? null : styles.fillRow]}>
      {button}
      <AppText variant="footnote" color="secondary" style={styles.reason}>
        {reason}
      </AppText>
    </View>
  );
}

Button.Icon = Icon;

const styles = StyleSheet.create({
  base: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  fill: { flex: 1 },
  fillRow: { alignSelf: 'stretch' },
  label: { flexShrink: 1 },
  spinner: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  reasoned: { gap: theme.space['2'] },
  reason: { textAlign: 'center' },
});

export interface ButtonRowProps {
  children: ReactNode;
  testID?: string;
}

/**
 * Buttons side by side. Every child takes an equal share and the row stretches them to the height
 * of the tallest, so a label that wraps at a large font size never leaves its sibling shorter.
 */
export function ButtonRow({ children, testID }: ButtonRowProps) {
  return (
    <View testID={testID} style={rowStyles.row}>
      {children}
    </View>
  );
}

const rowStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'stretch', gap: theme.space['2'] },
});

import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText, type TextVariant } from './AppText';
import { buttonColors } from './Button';
import { haptic } from './haptics';
import { hitSlopFor, holdDurationMs, holdFillOpacity, holdPreviewProgress } from './metrics';
import { settle, usePressPhysics } from './motion';
import { useReducedMotion, useScreenReaderEnabled } from './useReducedMotion';

export const holdButtonVariants = ['primary', 'destructive'] as const;
export const holdButtonSizes = ['lg', 'md'] as const;
export const holdButtonStates = ['default', 'holding', 'disabled', 'loading'] as const;

export type HoldButtonVariant = (typeof holdButtonVariants)[number];
export type HoldButtonSize = (typeof holdButtonSizes)[number];
export type HoldButtonState = (typeof holdButtonStates)[number];

export interface HoldButtonProps {
  /** Called once, after the full hold or after the two-step confirmation for screen readers. */
  onConfirm: () => void;
  label?: string;
  holdingLabel?: string;
  confirmedLabel?: string;
  variant?: HoldButtonVariant;
  size?: HoldButtonSize;
  /** Forces a state for previews. A completed hold stays confirmed until the screen remounts it. */
  state?: HoldButtonState;
  testID?: string;
}

const dimensions: Readonly<
  Record<HoldButtonSize, { height: number; paddingX: number; type: TextVariant }>
> = {
  lg: { height: theme.size['button-lg'], paddingX: theme.space['6'], type: 'headline' },
  md: { height: theme.size['button-md'], paddingX: theme.space['5'], type: 'body' },
};

const armWindowMs = 5000;
const seconds = String(holdDurationMs / 1000);

type Phase = 'idle' | 'holding' | 'confirmed';

export function HoldButton({
  onConfirm,
  label = 'Hold to sign',
  holdingLabel = 'Keep holding',
  confirmedLabel = 'Signing',
  variant = 'primary',
  size = 'lg',
  state = 'default',
  testID,
}: HoldButtonProps) {
  const reduced = useReducedMotion();
  const screenReader = useScreenReaderEnabled();
  const physics = usePressPhysics(size === 'lg' ? 'large' : 'medium');
  const [phase, setPhase] = useState<Phase>('idle');
  const [armed, setArmed] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The timer outlives the render that started it, so it must call the latest handler.
  const onConfirmRef = useRef(onConfirm);
  useEffect(() => {
    onConfirmRef.current = onConfirm;
  }, [onConfirm]);
  const progress = useSharedValue(state === 'holding' ? holdPreviewProgress : 0);
  const fillStyle = useAnimatedStyle(() => ({ width: `${String(progress.value * 100)}%` }));

  const { height, paddingX, type } = dimensions[size];
  const palette = buttonColors[variant];
  const inert = state === 'disabled' || state === 'loading' || phase === 'confirmed';

  const clearTimers = useCallback(() => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    if (armTimer.current !== null) clearTimeout(armTimer.current);
    holdTimer.current = null;
    armTimer.current = null;
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const confirm = useCallback(() => {
    clearTimers();
    setArmed(false);
    setPhase('confirmed');
    haptic('hold-complete');
    onConfirmRef.current();
  }, [clearTimers]);

  function handlePressIn() {
    physics.pressIn();
    if (inert || phase !== 'idle') return;
    setPhase('holding');
    progress.value = withTiming(1, { duration: holdDurationMs, easing: Easing.linear });
    holdTimer.current = setTimeout(confirm, holdDurationMs);
  }

  function handlePressOut() {
    physics.pressOut();
    if (phase !== 'holding') return;
    clearTimers();
    setPhase('idle');
    // Releasing early drains the fill instead of snapping it away.
    progress.value = settle(0, 'smooth', reduced);
  }

  function handlePress() {
    // Touch users commit by holding. Only a screen reader's activation gesture comes here,
    // because it cannot hold, so it gets an explicit second step instead.
    if (!screenReader || inert || phase !== 'idle') return;
    if (!armed) {
      setArmed(true);
      armTimer.current = setTimeout(() => {
        setArmed(false);
      }, armWindowMs);
      return;
    }
    confirm();
  }

  const visibleLabel =
    phase === 'confirmed'
      ? confirmedLabel
      : phase === 'holding'
        ? holdingLabel
        : armed
          ? 'Tap again to sign'
          : label;

  const hint = screenReader
    ? 'Double tap to arm, then double tap again to sign.'
    : `Press and hold for ${seconds} seconds to sign.`;

  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={visibleLabel}
      accessibilityHint={hint}
      accessibilityState={{ disabled: inert, busy: state === 'loading' || phase === 'confirmed' }}
      disabled={inert}
      hitSlop={hitSlopFor(height)}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      onPress={handlePress}
      // Sliding off the button counts as releasing it, so a drifting thumb cancels the hold.
      pressRetentionOffset={0}
      style={[
        styles.base,
        {
          minHeight: height,
          borderRadius: height / 2,
          paddingHorizontal: paddingX,
          backgroundColor: palette.background,
          opacity: state === 'disabled' ? theme.opacity.disabled : 1,
        },
      ]}
    >
      <Animated.View style={[styles.fill, physics.style]} pointerEvents="none">
        <Animated.View
          testID="hold-progress"
          style={[styles.bar, { backgroundColor: palette.foreground }, fillStyle]}
        />
      </Animated.View>
      <AppText
        variant={type}
        weight="600"
        style={[{ color: palette.foreground }, state === 'loading' ? styles.hidden : null]}
      >
        {visibleLabel}
      </AppText>
      {state === 'loading' ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <View style={styles.spinner}>
            <ActivityIndicator testID="hold-spinner" color={palette.foreground} />
          </View>
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fill: StyleSheet.absoluteFill,
  bar: { height: '100%', opacity: holdFillOpacity },
  hidden: { opacity: 0 },
  spinner: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});

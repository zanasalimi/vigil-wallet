import { useCallback, useEffect, useRef, useState } from 'react';
import { type AccessibilityActionEvent, Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { componentCopy } from '../copy/components';
import { reduceMotion } from '../motion/reduceMotion';
import { spring, theme } from '../theme';
import type { TextVariant } from './AppText';
import { buttonColors } from './Button';
import { haptic } from './haptics';
import { hitSlopFor, holdDurationMs, holdFillOpacity, holdPreviewProgress } from './metrics';
import { DotMatrix } from './DotMatrix';
import { MorphText } from './MorphText';
import { settle, useShake, usePressPhysics } from './motion';
import { Spinner } from './Spinner';
import { announce, useAssistiveTechnology } from './a11y';

export const holdButtonVariants = ['primary', 'destructive'] as const;
export const holdButtonSizes = ['lg', 'md'] as const;
export const holdButtonStates = ['default', 'holding', 'disabled', 'loading', 'error'] as const;

export type HoldButtonVariant = (typeof holdButtonVariants)[number];
export type HoldButtonSize = (typeof holdButtonSizes)[number];
export type HoldButtonState = (typeof holdButtonStates)[number];

export interface HoldButtonProps {
  /** Called once, after the full hold or after the two-step confirmation for screen readers. */
  onConfirm: () => void;
  /** The action as a verb, for the labels and announcements: "Hold to sign", "Tap again to sign". */
  verb?: string;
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

// The kit ticks at every quarter of the hold, three times before the finish.
const holdTicks = 4;
const finishScale = 0.97;
const armWindowMs = 5000;
// An activation can arrive as both an accessibility action and a press; one gesture must
// never arm and sign.
const advanceGapMs = 300;
const armWindowSeconds = armWindowMs / 1000;
const seconds = String(holdDurationMs / 1000);

type Phase = 'idle' | 'holding' | 'confirmed';

export function HoldButton({
  onConfirm,
  verb = 'sign',
  label = componentCopy.hold.hold(verb),
  holdingLabel = 'Keep holding',
  confirmedLabel = 'Signing',
  variant = 'primary',
  size = 'lg',
  state = 'default',
  testID,
}: HoldButtonProps) {
  const assistive = useAssistiveTechnology();
  const physics = usePressPhysics({ soft: true });
  const shaker = useShake();
  const [phase, setPhase] = useState<Phase>('idle');
  const [armed, setArmed] = useState(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const lastAdvance = useRef(0);
  // A finger still down when the hold completes owns the touch. If the confirmed action removes
  // this button at once (a sheet closing), the touch ends on a view that is gone, the responder
  // system never sees it finish and swallows the next tap on whatever opens next. So the action
  // waits for the finger to lift.
  const touching = useRef(false);
  const [awaitingRelease, setAwaitingRelease] = useState(false);
  // The timer outlives the render that started it, so it must call the latest handler.
  const onConfirmRef = useRef(onConfirm);
  useEffect(() => {
    onConfirmRef.current = onConfirm;
  }, [onConfirm]);
  const progress = useSharedValue(state === 'holding' ? holdPreviewProgress : 0);
  // The fill grows from the left edge as a scale, not a width, so it never triggers a layout.
  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.value }] }));
  // The kit squashes the finished button to 97 percent and lets it spring back.
  const finish = useSharedValue(1);
  const finishStyle = useAnimatedStyle(() => ({ transform: [{ scale: finish.value }] }));

  // The button shakes once on entering `error`, with the error haptic; reduced motion flashes.
  useEffect(() => {
    if (state !== 'error') return;
    shaker.shake();
    haptic('error');
    // The action failed after the hold completed, so the person must be able to hold again.
    setPhase('idle');
    progress.value = 0;
  }, [state, shaker, progress]);

  // An action that ends without success, such as a signature turned down, hands the button back
  // from loading to default; the person must be able to hold again then too.
  const previous = useRef(state);
  useEffect(() => {
    const was = previous.current;
    previous.current = state;
    if (was !== 'loading' || state !== 'default') return;
    setPhase('idle');
    progress.value = 0;
  }, [state, progress]);

  const { height, paddingX, type } = dimensions[size];
  const palette = buttonColors[variant];
  const inert = state === 'disabled' || state === 'loading' || phase === 'confirmed';

  const clearTimers = useCallback(() => {
    if (holdTimer.current !== null) clearTimeout(holdTimer.current);
    if (armTimer.current !== null) clearTimeout(armTimer.current);
    holdTimer.current = null;
    armTimer.current = null;
    tickTimers.current.forEach(clearTimeout);
    tickTimers.current = [];
  }, []);

  useEffect(() => clearTimers, [clearTimers]);

  const confirm = useCallback(() => {
    clearTimers();
    setArmed(false);
    setPhase('confirmed');
    haptic('success');
    if (!reduceMotion.value) {
      finish.value = finishScale;
      finish.value = withSpring(1, spring('bouncy'));
    }
    if (touching.current) {
      setAwaitingRelease(true);
      return;
    }
    onConfirmRef.current();
  }, [clearTimers, finish]);

  function handlePressIn() {
    physics.pressIn();
    touching.current = true;
    if (inert || phase !== 'idle') return;
    haptic('primary-press');
    setPhase('holding');
    // A soft tick at each quarter tells the thumb how far along it is.
    tickTimers.current = [1, 2, 3].map((quarter) =>
      setTimeout(
        () => {
          haptic('hold-tick');
        },
        (holdDurationMs * quarter) / holdTicks,
      ),
    );
    progress.value = withTiming(1, { duration: holdDurationMs, easing: Easing.linear });
    holdTimer.current = setTimeout(confirm, holdDurationMs);
  }

  function handlePressOut() {
    physics.pressOut();
    touching.current = false;
    if (awaitingRelease) {
      setAwaitingRelease(false);
      onConfirmRef.current();
      return;
    }
    if (phase !== 'holding') return;
    clearTimers();
    setPhase('idle');
    // Releasing early drains the fill instead of snapping it away.
    progress.value = settle(0, 'smooth');
  }

  // The two-step path for anyone who cannot hold: screen reader, switch and voice control.
  function advance() {
    if (inert || phase !== 'idle') return;
    const now = Date.now();
    if (now - lastAdvance.current < advanceGapMs) return;
    lastAdvance.current = now;
    if (!armed) {
      setArmed(true);
      announce(componentCopy.hold.again(verb, armWindowSeconds));
      armTimer.current = setTimeout(() => {
        setArmed(false);
        announce(componentCopy.hold.expired(confirmedLabel, verb));
      }, armWindowMs);
      return;
    }
    confirm();
  }

  function handlePress() {
    // Touch users commit by holding, so a plain press only counts when something other than
    // a finger is driving the screen.
    if (assistive) advance();
  }

  function handleAction(event: AccessibilityActionEvent) {
    if (event.nativeEvent.actionName === 'activate') advance();
  }

  const visibleLabel =
    phase === 'confirmed'
      ? confirmedLabel
      : phase === 'holding'
        ? holdingLabel
        : armed
          ? componentCopy.hold.armedLabel(verb)
          : label;

  const hint = assistive
    ? `Double tap to arm, then double tap again to ${verb}.`
    : `Press and hold for ${seconds} seconds to ${verb}.`;

  const confirmed = phase === 'confirmed';
  const actionLabel = verb.charAt(0).toUpperCase() + verb.slice(1);
  const ringColor = palette.foreground;

  return (
    <Animated.View style={shaker.style}>
      <Animated.View style={[finishStyle, physics.style]}>
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={visibleLabel}
          accessibilityHint={hint}
          accessibilityActions={[{ name: 'activate', label: actionLabel }]}
          onAccessibilityAction={handleAction}
          accessibilityState={{ disabled: inert, busy: state === 'loading' || confirmed }}
          // Stays live until the finger lifts so the release reaches this button.
          disabled={inert && !awaitingRelease}
          hitSlop={hitSlopFor(height)}
          onLayout={physics.onLayout}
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
          <Animated.View style={styles.fill} pointerEvents="none">
            <Animated.View
              testID="hold-progress"
              style={[
                styles.bar,
                {
                  backgroundColor: palette.foreground,
                  opacity:
                    variant === 'destructive'
                      ? holdFillOpacity.destructive
                      : holdFillOpacity.primary,
                },
                fillStyle,
              ]}
            />
          </Animated.View>
          <View style={styles.ring} pointerEvents="none">
            {state === 'loading' ? (
              <Spinner testID="hold-spinner" color={ringColor} />
            ) : (
              <DotMatrix
                testID="hold-ring"
                pattern={confirmed ? 'check' : 'ring'}
                progress={progress}
                size={ringSize}
                color={ringColor}
                floor={0.18}
              />
            )}
          </View>
          <MorphText
            variant={type}
            weight="600"
            style={[styles.label, { color: palette.foreground }]}
          >
            {visibleLabel}
          </MorphText>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

const ringSize = 24;

const styles = StyleSheet.create({
  base: {
    alignSelf: 'stretch',
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fill: StyleSheet.absoluteFill,
  bar: { height: '100%', transformOrigin: 'left', width: '100%' },
  ring: { height: ringSize, width: ringSize },
  label: { flexShrink: 1, textAlign: 'center' },
});

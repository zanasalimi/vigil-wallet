import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { componentCopy } from '../copy/components';
import { heavyDrag } from '../motion/physics';
import { theme } from '../theme';
import { announce } from './a11y';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { settle } from './motion';
import { Spinner } from './Spinner';

export const slideVariants = ['primary', 'destructive'] as const;
export const slideStates = ['default', 'disabled', 'loading', 'done'] as const;
export type SlideVariant = (typeof slideVariants)[number];
export type SlideState = (typeof slideStates)[number];

export interface SlideToConfirmProps {
  label: string;
  /** The action as a verb, for the two-step alternative: "Tap again to send". */
  verb?: string;
  /** Shown once confirmed, for example "Sent". */
  doneLabel: string;
  onConfirm: () => void;
  variant?: SlideVariant;
  state?: SlideState;
  testID?: string;
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

// Measurements from the kit: a 64 point track, a 56 point knob with a 4 point margin, and a ring
// around the knob that fills while it is held at the end.
const trackHeight = 64;
const knobSize = 56;
const margin = 4;
const ringRadius = 30;
const ringLength = 2 * Math.PI * ringRadius;
const ringStroke = 3;
const dockSlack = 2;
const dwellMs = 450;
const armWindowMs = 5000;
const advanceGapMs = 300;

/**
 * Slide to confirm. The knob follows the finger 1:1 for the first 65% and then gets heavier. At
 * the end a ring fills over 450 ms while the finger stays; leaving early lets go. Released
 * anywhere else, the knob falls back on the `heavy` spring carrying the release velocity.
 */
export function SlideToConfirm({
  label,
  verb = 'confirm',
  doneLabel,
  onConfirm,
  variant = 'primary',
  state = 'default',
  testID = 'slide',
}: SlideToConfirmProps) {
  const trackWidth = useSharedValue(0);
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const dwell = useSharedValue(0);
  const docked = useSharedValue(false);
  const [armed, setArmed] = useState(false);
  const armTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAdvance = useRef(0);
  const onConfirmRef = useRef(onConfirm);
  useEffect(() => {
    onConfirmRef.current = onConfirm;
  }, [onConfirm]);

  const done = state === 'done';
  const inert = state === 'disabled' || state === 'loading' || done;
  const destructive = variant === 'destructive';

  const maxTravel = useCallback(() => trackWidth.value - trackHeight, [trackWidth]);

  const commit = useCallback(() => {
    haptic('success');
    onConfirmRef.current();
  }, []);

  function ringDocked() {
    haptic('swipe-armed');
  }

  useEffect(() => {
    // A confirmed slide parks the knob at the end, whoever confirmed it.
    if (done) x.value = settle(maxTravel(), 'heavy');
    else if (!docked.value) x.value = settle(0, 'heavy');
  }, [done, x, docked, maxTravel]);

  useEffect(
    () => () => {
      if (armTimer.current !== null) clearTimeout(armTimer.current);
    },
    [],
  );

  const pan = usePanGesture({
    enabled: !inert,
    minDistance: 0,
    onActivate: () => {
      'worklet';
      start.value = x.value;
    },
    onUpdate: (event) => {
      'worklet';
      const max = trackWidth.value - trackHeight;
      const raw = start.value + event.translationX;
      const atEnd = raw >= max - dockSlack;
      x.value = atEnd ? max : heavyDrag(raw, max);
      if (atEnd && !docked.value) {
        docked.value = true;
        scheduleOnRN(ringDocked);
        dwell.value = withTiming(1, { duration: dwellMs, easing: Easing.linear }, (finished) => {
          if (finished === true) scheduleOnRN(commit);
        });
      } else if (!atEnd && docked.value) {
        docked.value = false;
        dwell.value = withTiming(0, { duration: 200 });
      }
    },
    onDeactivate: (event) => {
      'worklet';
      if (dwell.value >= 1) return;
      docked.value = false;
      dwell.value = withTiming(0, { duration: 200 });
      x.value = settle(0, 'heavy', Math.min(0, event.velocityX));
    },
  });

  const knobStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  const trailStyle = useAnimatedStyle(() => ({ width: x.value + trackHeight }));
  const labelStyle = useAnimatedStyle(() => {
    const max = Math.max(1, trackWidth.value - trackHeight);
    return { opacity: done ? 1 : Math.min(1, Math.max(0, 1 - (x.value / max) * 1.6)) };
  });
  const ringProps = useAnimatedProps(() => ({ strokeDashoffset: ringLength * (1 - dwell.value) }));

  // The two-step path for anyone who cannot slide: arm, then confirm within five seconds.
  function advance() {
    if (inert) return;
    const now = Date.now();
    if (now - lastAdvance.current < advanceGapMs) return;
    lastAdvance.current = now;
    if (!armed) {
      setArmed(true);
      announce(componentCopy.hold.again(verb, armWindowMs / 1000));
      armTimer.current = setTimeout(() => {
        setArmed(false);
      }, armWindowMs);
      return;
    }
    if (armTimer.current !== null) clearTimeout(armTimer.current);
    setArmed(false);
    commit();
  }

  function handleAction(event: AccessibilityActionEvent) {
    if (event.nativeEvent.actionName === 'activate') advance();
  }

  const knobColor = done
    ? theme.color.action.confirm
    : destructive
      ? theme.color.action.destructive
      : theme.color.action.primary;
  const onKnob = done
    ? theme.color.action['on-confirm']
    : destructive
      ? theme.color.action['on-destructive']
      : theme.color.action['on-primary'];
  const trailColor = done
    ? theme.color.status['safe-bg']
    : destructive
      ? theme.color.status['danger-bg']
      : theme.color.background['surface-3'];

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="button"
      accessibilityLabel={done ? doneLabel : armed ? componentCopy.hold.armedLabel(verb) : label}
      accessibilityHint={componentCopy.slide.hint}
      accessibilityActions={[{ name: 'activate', label }]}
      onAccessibilityAction={handleAction}
      accessibilityState={{ disabled: inert, busy: state === 'loading' }}
      onLayout={(event) => {
        trackWidth.value = event.nativeEvent.layout.width;
      }}
      style={[
        styles.track,
        {
          backgroundColor: theme.color.background['surface-1'],
          opacity: state === 'disabled' ? theme.opacity.disabled : 1,
        },
      ]}
    >
      <Animated.View
        testID={`${testID}-trail`}
        style={[styles.trail, { backgroundColor: trailColor }, trailStyle]}
      />
      <Animated.View style={[styles.labelBox, labelStyle]} pointerEvents="none">
        <AppText
          variant="headline"
          weight="600"
          style={[styles.label, done ? { color: theme.color.status.safe } : null]}
        >
          {done ? doneLabel : armed ? componentCopy.hold.armedLabel(verb) : label}
        </AppText>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View
          testID={`${testID}-knob`}
          style={[styles.knob, { backgroundColor: knobColor }, knobStyle]}
        >
          <Svg style={styles.ring} width={trackHeight} height={trackHeight} viewBox="0 0 64 64">
            <AnimatedCircle
              cx={32}
              cy={32}
              r={ringRadius}
              fill="none"
              stroke={
                knobColor === theme.color.action.primary ? theme.color.text.primary : knobColor
              }
              strokeWidth={ringStroke}
              strokeLinecap="round"
              strokeDasharray={ringLength}
              transform="rotate(-90 32 32)"
              animatedProps={ringProps}
            />
          </Svg>
          {state === 'loading' ? (
            <Spinner testID={`${testID}-spinner`} color={onKnob} />
          ) : (
            <Icon
              name={done ? 'check' : 'chevron-right'}
              size={theme.size['icon-lg']}
              color={onKnob}
            />
          )}
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    borderRadius: trackHeight / 2,
    height: trackHeight,
    overflow: 'hidden',
    alignSelf: 'stretch',
  },
  trail: {
    borderRadius: trackHeight / 2,
    bottom: 0,
    left: 0,
    position: 'absolute',
    top: 0,
  },
  labelBox: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    paddingLeft: theme.space['10'],
    position: 'absolute',
    right: 0,
    top: 0,
  },
  label: { textAlign: 'center' },
  knob: {
    alignItems: 'center',
    borderRadius: knobSize / 2,
    height: knobSize,
    justifyContent: 'center',
    left: margin,
    position: 'absolute',
    top: margin,
    width: knobSize,
  },
  ring: { position: 'absolute', left: -margin, top: -margin },
});

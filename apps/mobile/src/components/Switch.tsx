import { useEffect } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { componentCopy } from '../copy/components';
import { rubber, switchCommit } from '../motion/physics';
import { spring, theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { settle } from './motion';

export const switchStates = ['default', 'pressed', 'disabled'] as const;
export type SwitchState = (typeof switchStates)[number];

export interface SwitchProps {
  label: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  /** Forces a state for previews; a live press shows the pressed treatment on its own. */
  state?: SwitchState;
  /** Why it is disabled, shown under the control. */
  reason?: string;
  testID?: string;
}

const trackWidth = 52;
const trackHeight = 32;
const knobSize = 28;
const knobInset = 2;
const border = 1.5;
// Distance the knob travels: the track less both insets less the knob itself.
const travel = trackWidth - knobInset * 2 - knobSize;
// The knob gets a little wider while pressed, as if getting ready to move.
const widen = 6;
const glyphSize = 14;

/**
 * The kit's switch, never the platform one. The knob rides the `jelly` spring on the UI thread,
 * widens under the finger and can be dragged; letting go commits to the nearer end or to a fling.
 */
export function Switch({
  label,
  value,
  onValueChange,
  state = 'default',
  reason,
  testID = 'switch',
}: SwitchProps) {
  const disabled = state === 'disabled';
  const position = useSharedValue(value ? travel : 0);
  const wide = useSharedValue(state === 'pressed' ? 1 : 0);
  const start = useSharedValue(0);
  const dragging = useSharedValue(false);

  useEffect(() => {
    if (!dragging.value) position.value = settle(value ? travel : 0, 'jelly');
  }, [value, position, dragging]);

  function commit(next: boolean) {
    if (next === value) return;
    haptic('toggle');
    onValueChange(next);
  }

  const pan = usePanGesture({
    enabled: !disabled,
    minDistance: 3,
    onActivate: () => {
      'worklet';
      dragging.value = true;
      start.value = position.value;
    },
    onUpdate: (event) => {
      'worklet';
      const raw = Math.min(travel + 4, Math.max(-4, start.value + event.translationX));
      position.value =
        raw < 0 ? rubber(raw, 6) : raw > travel ? travel + rubber(raw - travel, 6) : raw;
    },
    onDeactivate: (event) => {
      'worklet';
      const next = switchCommit(position.value, event.velocityX, travel);
      position.value = withSpring(next ? travel : 0, {
        ...spring('jelly'),
        velocity: event.velocityX / 10,
      });
      scheduleOnRN(commit, next);
    },
    onFinalize: () => {
      'worklet';
      dragging.value = false;
      wide.value = settle(0, 'bouncy');
    },
  });

  const knobStyle = useAnimatedStyle(() => ({
    width: knobSize + wide.value * widen,
    transform: [{ translateX: (position.value * (travel - wide.value * widen)) / travel }],
  }));

  return (
    <View style={styles.wrapper}>
      <GestureDetector gesture={pan}>
        <Pressable
          testID={testID}
          accessibilityRole="switch"
          accessibilityLabel={label}
          accessibilityState={{ checked: value, disabled }}
          accessibilityValue={{
            text: value ? componentCopy.switch.on : componentCopy.switch.off,
          }}
          disabled={disabled}
          onPressIn={() => {
            wide.value = withSpring(1, spring('snappy'));
          }}
          onPressOut={() => {
            wide.value = settle(0, 'bouncy');
          }}
          onPress={() => {
            commit(!value);
          }}
          style={[
            styles.track,
            {
              backgroundColor: value
                ? theme.color.status.safe
                : theme.color.background['surface-4'],
              // The border stays when on, in the track colour, so the knob never shifts by 1.5.
              borderColor: value ? theme.color.status.safe : theme.color.border.control,
              opacity: disabled ? theme.opacity.disabled : 1,
            },
          ]}
        >
          <Animated.View
            testID={`${testID}-knob`}
            style={[styles.knob, { backgroundColor: theme.color.text.primary }, knobStyle]}
          >
            <View
              testID={value ? 'switch-glyph-on' : 'switch-glyph-off'}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
            >
              <Icon
                name={value ? 'check' : 'close'}
                size={glyphSize}
                color={theme.color.text.inverse}
              />
            </View>
          </Animated.View>
        </Pressable>
      </GestureDetector>
      {disabled && reason !== undefined ? (
        <AppText variant="footnote" color="secondary">
          {reason}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: { gap: theme.space['1.5'], alignItems: 'flex-end' },
  track: {
    borderRadius: trackHeight / 2,
    borderWidth: border,
    height: trackHeight,
    width: trackWidth,
  },
  knob: {
    alignItems: 'center',
    borderRadius: knobSize / 2,
    height: knobSize,
    justifyContent: 'center',
    left: knobInset - border,
    position: 'absolute',
    top: knobInset - border,
  },
});

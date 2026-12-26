import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { chipHeight, chipPictureInset, hitSlopFor } from './metrics';
import { usePressPhysics } from './motion';
import { useReducedMotion } from './useReducedMotion';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export const chipStates = ['default', 'pressed', 'disabled'] as const;
export type ChipState = (typeof chipStates)[number];

export interface ChipProps {
  label: string;
  selected: boolean;
  onPress?: () => void;
  /** A logo or avatar before the label, such as a network. Decorative: the label names the chip. */
  leading?: ReactNode;
  /** Forces a state for previews; a live press shows the pressed treatment on its own. */
  state?: ChipState;
  testID?: string;
}

/** A selectable pill for filters and networks. Place chips in a `radiogroup` so the choice is announced as one of several. */
export function Chip({
  label,
  selected,
  onPress,
  leading,
  state = 'default',
  testID = 'chip',
}: ChipProps) {
  const [pressed, setPressed] = useState(false);
  const reduced = useReducedMotion();
  const physics = usePressPhysics();
  const disabled = state === 'disabled';
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ selected, checked: selected, disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(chipHeight)}
      onLayout={physics.onLayout}
      onPressIn={() => {
        setPressed(true);
        physics.pressIn();
      }}
      onPressOut={() => {
        setPressed(false);
        physics.pressOut();
      }}
      onPress={() => {
        haptic('selection');
        onPress?.();
      }}
      style={[
        styles.chip,
        // With a picture the pill keeps the kit's 6 point inset on that side.
        leading === undefined ? null : styles.withPicture,
        {
          backgroundColor: selected
            ? theme.color.action.primary
            : pressed || state === 'pressed'
              ? theme.color.background['surface-3']
              : theme.color.background['surface-1'],
          opacity: disabled ? theme.opacity.disabled : 1,
          // The fill and the label colour ease over 200 ms when the selection moves.
          transitionProperty: 'backgroundColor',
          transitionDuration: reduced ? 0 : theme.motion.duration.crossfade,
        },
        physics.style,
      ]}
    >
      {leading}
      <AppText
        variant="subhead"
        weight="600"
        style={{ color: selected ? theme.color.action['on-primary'] : theme.color.text.secondary }}
      >
        {label}
      </AppText>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    justifyContent: 'center',
    minHeight: chipHeight,
    paddingHorizontal: theme.space['3.5'],
  },
  withPicture: { paddingLeft: chipPictureInset },
});

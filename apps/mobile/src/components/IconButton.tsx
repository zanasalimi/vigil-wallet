import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated from 'react-native-reanimated';

import { theme } from '../theme';
import { Icon, type IconName } from './Icon';
import { hitSlopFor, iconButtonSize, iconButtonSmall } from './metrics';
import { useIconMotion } from './iconMotion';
import { usePressPhysics } from './motion';

export const iconButtonSizes = ['md', 'sm'] as const;
export type IconButtonSize = (typeof iconButtonSizes)[number];
export const iconButtonTones = ['filled', 'clear'] as const;
export type IconButtonTone = (typeof iconButtonTones)[number];

export interface IconButtonProps {
  icon: IconName;
  /** Required: an icon alone has no name for a screen reader. */
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** `sm` is the 36 point button of banners and sheet headers. */
  size?: IconButtonSize;
  /** `clear` has no plate, for a button that sits on a tinted surface. */
  tone?: IconButtonTone;
  testID?: string;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

const dimensions: Readonly<Record<IconButtonSize, { box: number; glyph: number }>> = {
  md: { box: iconButtonSize, glyph: theme.size['icon-md'] },
  sm: { box: iconButtonSmall, glyph: 16 },
};

export function IconButton({
  icon,
  label,
  onPress,
  disabled = false,
  size = 'md',
  tone = 'filled',
  testID = 'icon-button',
}: IconButtonProps) {
  const [pressed, setPressed] = useState(false);
  const physics = usePressPhysics();
  const gesture = useIconMotion(icon);
  const { box, glyph } = dimensions[size];
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={hitSlopFor(box)}
      onPress={() => {
        gesture.play();
        onPress();
      }}
      onLayout={physics.onLayout}
      onPressIn={() => {
        setPressed(true);
        physics.pressIn();
      }}
      onPressOut={() => {
        setPressed(false);
        physics.pressOut();
      }}
      style={[
        styles.button,
        {
          width: box,
          height: box,
          borderRadius: box / 2,
          backgroundColor:
            tone === 'clear'
              ? 'transparent'
              : pressed
                ? theme.color.background['surface-3']
                : theme.color.background['surface-2'],
          opacity: disabled ? theme.opacity.disabled : 1,
        },
        physics.style,
      ]}
    >
      <Animated.View
        style={[
          gesture.style,
          gesture.origin === undefined ? null : { transformOrigin: gesture.origin },
        ]}
      >
        <Icon name={icon} size={glyph} color={theme.color.text.primary} />
      </Animated.View>
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: 'center', justifyContent: 'center' },
});

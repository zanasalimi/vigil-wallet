import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon, type IconName } from './Icon';
import { usePressPhysics } from './motion';

export const actionTileVariants = ['primary', 'default'] as const;
export const actionTileStates = ['default', 'pressed', 'disabled'] as const;
export type ActionTileVariant = (typeof actionTileVariants)[number];
export type ActionTileState = (typeof actionTileStates)[number];

export interface ActionTileProps {
  label: string;
  icon: IconName;
  variant?: ActionTileVariant;
  state?: ActionTileState;
  onPress?: () => void;
  testID?: string;
}

// The glyph box is a little wider than tall, with the label underneath.
const boxAspect = 1.18;

/** A quick action: a rounded glyph box with its label below. The first tile on Home is `primary`. */
export function ActionTile({
  label,
  icon,
  variant = 'default',
  state = 'default',
  onPress,
  testID = 'action-tile',
}: ActionTileProps) {
  const physics = usePressPhysics('large');
  const disabled = state === 'disabled';
  const primary = variant === 'primary';
  return (
    <Animated.View style={[styles.wrapper, physics.style]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPressIn={physics.pressIn}
        onPressOut={physics.pressOut}
        onPress={() => {
          haptic('primary-press');
          onPress?.();
        }}
        style={[styles.tile, { opacity: disabled ? theme.opacity.disabled : 1 }]}
      >
        <View
          testID={`${testID}-surface`}
          style={[
            styles.box,
            {
              backgroundColor: primary
                ? theme.color.action.primary
                : state === 'pressed'
                  ? theme.color.background['surface-2']
                  : theme.color.background['surface-1'],
            },
          ]}
        >
          <Icon
            name={icon}
            size={theme.size['icon-lg']}
            color={primary ? theme.color.action['on-primary'] : theme.color.text.primary}
          />
        </View>
        <AppText variant="footnote" color="secondary">
          {label}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: { flex: 1 },
  tile: { alignItems: 'center', gap: theme.space['2'] },
  box: {
    alignItems: 'center',
    alignSelf: 'stretch',
    aspectRatio: boxAspect,
    borderRadius: theme.radius.lg,
    justifyContent: 'center',
    minHeight: theme.size['action-tile'],
  },
});

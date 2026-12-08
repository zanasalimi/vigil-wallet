import { Pressable, StyleSheet } from 'react-native';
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

/** A square quick action. The first tile on Home is `primary` (white). */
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
        style={[
          styles.tile,
          {
            backgroundColor: primary
              ? theme.color.action.primary
              : state === 'pressed'
                ? theme.color.background['surface-3']
                : theme.color.action.secondary,
            opacity: disabled ? theme.opacity.disabled : 1,
          },
        ]}
      >
        <Icon
          name={icon}
          size={theme.size['icon-lg']}
          color={primary ? theme.color.action['on-primary'] : theme.color.action['on-secondary']}
        />
        <AppText
          variant="subhead"
          weight="600"
          style={{
            color: primary ? theme.color.action['on-primary'] : theme.color.action['on-secondary'],
          }}
        >
          {label}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: { flex: 1 },
  tile: {
    alignItems: 'center',
    borderRadius: theme.radius.lg,
    gap: theme.space['2'],
    justifyContent: 'center',
    minHeight: theme.size['action-tile'],
    paddingVertical: theme.space['3'],
  },
});

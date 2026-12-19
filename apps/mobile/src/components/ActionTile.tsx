import { Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { componentCopy } from '../copy/components';
import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon, type IconName } from './Icon';
import { useIconMotion } from './iconMotion';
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
  /** Count shown on the tile, for example requests waiting. */
  badge?: number;
  /** For a row of three: the box is wider than tall, so the row is no taller than one of four. */
  wide?: boolean;
  onPress?: () => void;
  testID?: string;
}

// The glyph box is a little wider than tall, with the label underneath.
const boxAspect = 1.18;
const wideBoxAspect = 1.62;

/** A quick action: a rounded glyph box with its label below. The first tile on Home is `primary`. */
export function ActionTile({
  label,
  icon,
  variant = 'default',
  state = 'default',
  badge,
  wide = false,
  onPress,
  testID = 'action-tile',
}: ActionTileProps) {
  const physics = usePressPhysics();
  const gesture = useIconMotion(icon);
  const disabled = state === 'disabled';
  const primary = variant === 'primary';
  return (
    <Animated.View testID={`${testID}-wrapper`} style={[styles.wrapper, physics.style]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={
          badge === undefined || badge <= 0
            ? label
            : `${label}, ${componentCopy.tabs.waiting(badge)}`
        }
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPressIn={() => {
          physics.pressIn();
        }}
        onPressOut={() => {
          physics.pressOut();
        }}
        onPress={() => {
          haptic('primary-press');
          gesture.play();
          onPress?.();
        }}
        style={[styles.tile, { opacity: disabled ? theme.opacity.disabled : 1 }]}
      >
        <View
          testID={`${testID}-surface`}
          style={[
            styles.box,
            wide ? { aspectRatio: wideBoxAspect } : null,
            {
              backgroundColor: primary
                ? theme.color.action.primary
                : state === 'pressed'
                  ? theme.color.background['surface-2']
                  : theme.color.background['surface-1'],
            },
          ]}
        >
          <Animated.View
            testID={`${testID}-glyph`}
            style={[
              gesture.style,
              gesture.origin === undefined ? null : { transformOrigin: gesture.origin },
            ]}
          >
            <Icon
              name={icon}
              size={theme.size['icon-base']}
              color={primary ? theme.color.action['on-primary'] : theme.color.text.primary}
            />
          </Animated.View>
          {badge === undefined || badge <= 0 ? null : (
            <View testID={`${testID}-badge`} style={styles.badge}>
              <AppText variant="caption" weight="600" style={styles.badgeText}>
                {componentCopy.moreCount(badge)}
              </AppText>
            </View>
          )}
        </View>
        <AppText variant="footnote" color="secondary" style={styles.label}>
          {label}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // A minimum width lets a row of tiles wrap to two lines instead of squeezing them at large text.
  wrapper: { flex: 1, minWidth: theme.size['action-tile'] },
  label: { textAlign: 'center' },
  badge: {
    backgroundColor: theme.color.status.danger,
    borderRadius: theme.radius.full,
    minWidth: theme.space['5'],
    paddingHorizontal: theme.space['1.5'],
    position: 'absolute',
    right: theme.space['2'],
    top: theme.space['2'],
    alignItems: 'center',
  },
  badgeText: { color: theme.color.action['on-destructive'] },
  tile: { alignItems: 'center', gap: theme.space['2'] },
  box: {
    alignItems: 'center',
    alignSelf: 'stretch',
    aspectRatio: boxAspect,
    borderRadius: theme.radius.tile,
    justifyContent: 'center',
    minHeight: theme.size['action-tile'],
  },
});

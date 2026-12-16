import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { componentCopy } from '../copy/components';
import { theme } from '../theme';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon, type IconName } from './Icon';
import { settle, usePressPhysics } from './motion';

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
  onPress?: () => void;
  testID?: string;
}

// Where each glyph leans while the tile is held, in points and degrees. Glyphs that point somewhere
// lean that way; the rest give a small turn.
const leans: Readonly<Partial<Record<IconName, { x: number; y: number; turn: number }>>> = {
  send: { x: 3, y: -3, turn: 0 },
  receive: { x: -3, y: 3, turn: 0 },
  swap: { x: 0, y: 0, turn: 12 },
  scan: { x: 0, y: 0, turn: 0 },
};
const fallbackLean = { x: 0, y: -2, turn: 0 };

// The glyph box is a little wider than tall, with the label underneath.
const boxAspect = 1.18;

/** A quick action: a rounded glyph box with its label below. The first tile on Home is `primary`. */
export function ActionTile({
  label,
  icon,
  variant = 'default',
  state = 'default',
  badge,
  onPress,
  testID = 'action-tile',
}: ActionTileProps) {
  const physics = usePressPhysics();
  const lean = leans[icon] ?? fallbackLean;
  const held = useSharedValue(0);
  const glyph = useAnimatedStyle(() => ({
    transform: [
      { translateX: lean.x * held.value },
      { translateY: lean.y * held.value },
      { rotate: `${String(lean.turn * held.value)}deg` },
    ],
  }));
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
          held.value = settle(1, 'bouncy');
        }}
        onPressOut={() => {
          physics.pressOut();
          held.value = settle(0, 'bouncy');
        }}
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
          <Animated.View testID={`${testID}-glyph`} style={glyph}>
            <Icon
              name={icon}
              size={theme.size['icon-lg']}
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

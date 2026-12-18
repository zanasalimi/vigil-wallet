import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { Icon } from './Icon';

export const txDirections = ['sent', 'received', 'approval', 'revoke'] as const;
export type TxDirection = (typeof txDirections)[number];
export const txStatuses = ['pending', 'confirmed', 'failed', 'stopped'] as const;
export type TxStatus = (typeof txStatuses)[number];

export interface TxIconProps {
  direction: TxDirection;
  status: TxStatus;
  /** `lg` is the 56 point plate at the top of the detail sheet. */
  size?: 'md' | 'lg';
  testID?: string;
}

const badges: Readonly<
  Record<TxStatus, { icon: 'check' | 'close' | 'timer'; background: string; foreground: string }>
> = {
  pending: {
    icon: 'timer',
    background: theme.color.status.warning,
    foreground: theme.color.text.inverse,
  },
  confirmed: {
    icon: 'check',
    background: theme.color.status.safe,
    foreground: theme.color.text.inverse,
  },
  failed: {
    icon: 'close',
    background: theme.color.status.danger,
    foreground: theme.color.action['on-destructive'],
  },
  stopped: {
    icon: 'close',
    background: theme.color.background['surface-4'],
    foreground: theme.color.text.primary,
  },
};

/**
 * The glyph of a transaction row with its outcome in the corner. Decorative: the row's own
 * text says what happened, and the corner shape differs by outcome as well as colour.
 */
export function TxIcon({ direction, status, size = 'md', testID = 'tx-icon' }: TxIconProps) {
  const badge = badges[status];
  const large = size === 'lg';
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.circle, large ? styles.circleLarge : null]}
    >
      <Icon
        name={glyphs[direction]}
        size={large ? theme.size['icon-lg'] : theme.size['icon-md']}
        color={theme.color.text.primary}
      />
      <View
        testID={`${testID}-${status}`}
        style={[styles.badge, { backgroundColor: badge.background }]}
      >
        <Icon
          name={badge.icon}
          size={theme.size['icon-sm'] - theme.space['1']}
          color={badge.foreground}
        />
      </View>
    </View>
  );
}

const glyphs = {
  sent: 'send',
  received: 'receive',
  approval: 'approvals',
  revoke: 'revoke',
} as const;
const circle = theme.size['touch-min-ios'];
const badge = theme.size['icon-sm'] + theme.space['0.5'];

const styles = StyleSheet.create({
  circle: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    height: circle,
    justifyContent: 'center',
    width: circle,
  },
  circleLarge: {
    height: theme.size['icon-xl'],
    width: theme.size['icon-xl'],
  },
  badge: {
    alignItems: 'center',
    borderColor: theme.color.background.canvas,
    borderRadius: theme.radius.full,
    borderWidth: theme.space['0.5'],
    bottom: -theme.space['1'],
    height: badge + theme.space['1'],
    justifyContent: 'center',
    position: 'absolute',
    right: -theme.space['1'],
    width: badge + theme.space['1'],
  },
});

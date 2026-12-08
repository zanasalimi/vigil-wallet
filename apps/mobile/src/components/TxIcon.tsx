import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { Icon } from './Icon';

export const txDirections = ['sent', 'received'] as const;
export type TxDirection = (typeof txDirections)[number];
export const txStatuses = ['pending', 'confirmed', 'failed', 'stopped'] as const;
export type TxStatus = (typeof txStatuses)[number];

export interface TxIconProps {
  direction: TxDirection;
  status: TxStatus;
  testID?: string;
}

const badges: Readonly<
  Record<TxStatus, { icon: 'check' | 'close' | 'clock'; background: string; foreground: string }>
> = {
  pending: {
    icon: 'clock',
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
export function TxIcon({ direction, status, testID = 'tx-icon' }: TxIconProps) {
  const badge = badges[status];
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.circle}
    >
      <Icon
        name={direction === 'sent' ? 'send' : 'receive'}
        size={theme.size['icon-md']}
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

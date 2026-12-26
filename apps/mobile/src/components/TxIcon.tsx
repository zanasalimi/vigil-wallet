import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { Icon } from './Icon';
import { Spinner } from './Spinner';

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
  Record<
    Exclude<TxStatus, 'pending'>,
    { icon: 'check' | 'close'; background: string; foreground: string }
  >
> = {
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
 * text says what happened, and the corner shape differs by outcome as well as colour. A send
 * still waiting has a turning ring of dots there, as in the kit.
 */
export function TxIcon({ direction, status, size = 'md', testID = 'tx-icon' }: TxIconProps) {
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
      {status === 'pending' ? (
        <View testID={`${testID}-pending`} style={styles.ring}>
          <Spinner size={ring} testID={`${testID}-spinner`} />
        </View>
      ) : (
        <View
          testID={`${testID}-${status}`}
          style={[styles.badge, { backgroundColor: badges[status].background }]}
        >
          <Icon
            name={badges[status].icon}
            size={theme.size['icon-sm'] - theme.space['1']}
            color={badges[status].foreground}
          />
        </View>
      )}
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
const ring = theme.size['icon-field'];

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
  // Sits on the surface behind the icon so the dots read on their own, as the kit's ring does.
  ring: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.full,
    bottom: -theme.space['1'],
    height: ring,
    justifyContent: 'center',
    position: 'absolute',
    right: -theme.space['1'],
    width: ring,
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

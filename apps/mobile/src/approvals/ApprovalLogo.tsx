import { StyleSheet, View } from 'react-native';

import { Icon } from '../components/Icon';
import {
  badgeIconSize,
  statusDotOverhang,
  statusDotSize,
  tokenBadgeRing,
} from '../components/metrics';
import { TokenAvatar } from '../components/TokenAvatar';
import { theme } from '../theme';
import { avatarLogos } from '../tokens/logos';
import { isUnlimited, type ApprovalRow } from './rows';

export type ApprovalFlag = 'warning' | 'danger';

/**
 * The kit marks an approval that needs a look with a dot on the corner of its logo: a hacked or
 * reported app always, and a warning when the grant is also unlimited. A grant of a fixed amount
 * with a warning word, such as "Old", gets the word alone.
 */
export function approvalFlag(row: ApprovalRow, variant: string): ApprovalFlag | null {
  if (variant === 'danger') return 'danger';
  return variant === 'warning' && isUnlimited(row) ? 'warning' : null;
}

const looks = {
  warning: { background: theme.color.status.warning, ink: theme.color.text.inverse },
  danger: { background: theme.color.status.danger, ink: theme.color.action['on-destructive'] },
} as const;

/** The token's logo for an approval row. The dot takes the corner the network badge would use. */
export function ApprovalLogo({ row, flag }: { row: ApprovalRow; flag: ApprovalFlag | null }) {
  const logos = avatarLogos(row.chainId, row.token, row.symbol);
  return (
    <View>
      <TokenAvatar
        symbol={row.symbol}
        surface="card"
        {...(logos.logo === undefined ? {} : { logo: logos.logo })}
        {...(flag === null && logos.networkLogo !== undefined
          ? { networkLogo: logos.networkLogo }
          : {})}
      />
      {flag === null ? null : (
        <View
          testID="approval-flag"
          style={[styles.dot, { backgroundColor: looks[flag].background }]}
        >
          <Icon name="alert" size={badgeIconSize} color={looks[flag].ink} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  dot: {
    alignItems: 'center',
    borderColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.full,
    borderWidth: tokenBadgeRing,
    bottom: -(statusDotOverhang + tokenBadgeRing),
    height: statusDotSize + 2 * tokenBadgeRing,
    justifyContent: 'center',
    position: 'absolute',
    right: -(statusDotOverhang + tokenBadgeRing),
    width: statusDotSize + 2 * tokenBadgeRing,
  },
});

import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export interface TokenAvatarProps {
  symbol: string;
  /** Only ever passed for a token on a bundled list; unlisted tokens get a monogram. */
  logo?: ImageSourcePropType;
  /** First letters of the network name, drawn in the corner badge. */
  network?: string;
  testID?: string;
}

function monogram(symbol: string): string {
  const first = Array.from(symbol.trim().replace(/[\u27e8].*?[\u27e9]/gu, ''))[0];
  return (first ?? '?').toUpperCase();
}

/** Decorative: the row it sits in names the token and network in text. */
export function TokenAvatar({ symbol, logo, network, testID = 'token-avatar' }: TokenAvatarProps) {
  return (
    <View
      testID={testID}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.frame}
    >
      <View style={styles.circle}>
        {logo === undefined ? (
          <AppText variant="headline" color="secondary">
            {monogram(symbol)}
          </AppText>
        ) : (
          <Image testID={`${testID}-logo`} source={logo} style={styles.circle} />
        )}
      </View>
      {network === undefined ? null : (
        <View testID={`${testID}-network`} style={styles.badge}>
          <AppText variant="caption" weight="600" style={styles.badgeText}>
            {monogram(network)}
          </AppText>
        </View>
      )}
    </View>
  );
}

const size = theme.size['avatar-token'];
const badge = theme.size['avatar-chain-badge'];

const styles = StyleSheet.create({
  frame: { height: size, width: size },
  circle: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-3'],
    borderRadius: theme.radius.full,
    height: size,
    justifyContent: 'center',
    overflow: 'hidden',
    width: size,
  },
  badge: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-4'],
    borderColor: theme.color.background.canvas,
    borderRadius: theme.radius.full,
    borderWidth: 2,
    bottom: -theme.space['0.5'],
    height: badge,
    justifyContent: 'center',
    position: 'absolute',
    right: -theme.space['0.5'],
    width: badge,
  },
  badgeText: { fontSize: 9, lineHeight: 12 },
});

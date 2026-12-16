import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { tokenBadgeOverhang, tokenBadgeRing, tokenBadgeSize, tokenLogoSize } from './metrics';

export interface TokenAvatarProps {
  symbol: string;
  /** Only ever passed for a token on a bundled list; unlisted tokens get a monogram. */
  logo?: ImageSourcePropType;
  /** The network's own logo, drawn in the corner badge. */
  networkLogo?: ImageSourcePropType;
  testID?: string;
}

function monogram(symbol: string): string {
  const first = Array.from(symbol.trim().replace(/[\u27e8].*?[\u27e9]/gu, ''))[0];
  return (first ?? '?').toUpperCase();
}

/** Decorative: the row it sits in names the token and network in text. */
export function TokenAvatar({
  symbol,
  logo,
  networkLogo,
  testID = 'token-avatar',
}: TokenAvatarProps) {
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
      {networkLogo === undefined ? null : (
        <View testID={`${testID}-network`} style={styles.badge}>
          <Image source={networkLogo} style={styles.badgeLogo} />
        </View>
      )}
    </View>
  );
}

const size = tokenLogoSize;
const badge = tokenBadgeSize;

const styles = StyleSheet.create({
  frame: { height: size, width: size },
  circle: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    height: size,
    justifyContent: 'center',
    overflow: 'hidden',
    width: size,
  },
  badge: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    // A ring of the screen's own colour cuts the badge out of the logo behind it.
    borderColor: theme.color.background.canvas,
    borderWidth: tokenBadgeRing,
    bottom: -(tokenBadgeOverhang + tokenBadgeRing),
    height: badge + 2 * tokenBadgeRing,
    justifyContent: 'center',
    position: 'absolute',
    right: -(tokenBadgeOverhang + tokenBadgeRing),
    width: badge + 2 * tokenBadgeRing,
  },
  badgeLogo: { borderRadius: theme.radius.full, height: '100%', width: '100%' },
});

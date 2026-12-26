import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import {
  tokenBadgeOverhang,
  tokenBadgeOverhangBar,
  tokenBadgeOverhangHero,
  tokenBadgeOverhangSmall,
  tokenBadgeRingBar,
  tokenBadgeRingHero,
  tokenBadgeRing,
  tokenBadgeRingSmall,
  tokenBadgeSize,
  tokenBadgeSizeBar,
  tokenBadgeSizeHero,
  tokenBadgeSizeSmall,
  tokenLogoSize,
  tokenLogoSizeBar,
  tokenLogoSizeHero,
  tokenLogoSizeSmall,
  tokenLogoSizeToast,
  tokenBadgeSizeToast,
  tokenBadgeOverhangToast,
  tokenBadgeRingToast,
} from './metrics';

export interface TokenAvatarProps {
  symbol: string;
  /** Only ever passed for a token on a bundled list; unlisted tokens get a monogram. */
  logo?: ImageSourcePropType;
  /** The network's own logo, drawn in the corner badge. */
  networkLogo?: ImageSourcePropType;
  /** `bar` (24) sits beside a title, `sm` (32) beside a label, `md` (44) is a list row and `hero` (56) heads a token's page. */
  size?: 'bar' | 'sm' | 'toast' | 'md' | 'hero';
  /** What the logo sits on, so the ring that cuts the network badge out matches it. */
  surface?: 'canvas' | 'card';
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
  size = 'md',
  surface = 'canvas',
  testID = 'token-avatar',
}: TokenAvatarProps) {
  const styles = stylesBySize[surface][size];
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

const dimensions = {
  bar: {
    logo: tokenLogoSizeBar,
    badge: tokenBadgeSizeBar,
    overhang: tokenBadgeOverhangBar,
    ring: tokenBadgeRingBar,
  },
  hero: {
    logo: tokenLogoSizeHero,
    badge: tokenBadgeSizeHero,
    overhang: tokenBadgeOverhangHero,
    ring: tokenBadgeRingHero,
  },
  toast: {
    logo: tokenLogoSizeToast,
    badge: tokenBadgeSizeToast,
    overhang: tokenBadgeOverhangToast,
    ring: tokenBadgeRingToast,
  },
  md: {
    logo: tokenLogoSize,
    badge: tokenBadgeSize,
    overhang: tokenBadgeOverhang,
    ring: tokenBadgeRing,
  },
  sm: {
    logo: tokenLogoSizeSmall,
    badge: tokenBadgeSizeSmall,
    overhang: tokenBadgeOverhangSmall,
    ring: tokenBadgeRingSmall,
  },
} as const;

function build(
  { logo, badge, overhang, ring }: (typeof dimensions)[keyof typeof dimensions],
  surface: 'canvas' | 'surface-1',
) {
  return StyleSheet.create({
    frame: { height: logo, width: logo },
    circle: {
      alignItems: 'center',
      backgroundColor: theme.color.background['surface-2'],
      borderRadius: theme.radius.full,
      height: logo,
      justifyContent: 'center',
      overflow: 'hidden',
      width: logo,
    },
    badge: {
      alignItems: 'center',
      backgroundColor: theme.color.background['surface-2'],
      borderRadius: theme.radius.full,
      // A ring of the screen's own colour cuts the badge out of the logo behind it.
      borderColor: theme.color.background[surface],
      borderWidth: ring,
      bottom: -(overhang + ring),
      height: badge + 2 * ring,
      justifyContent: 'center',
      position: 'absolute',
      right: -(overhang + ring),
      width: badge + 2 * ring,
    },
    badgeLogo: { borderRadius: theme.radius.full, height: '100%', width: '100%' },
  });
}

function buildAll(surface: 'canvas' | 'surface-1') {
  return {
    bar: build(dimensions.bar, surface),
    sm: build(dimensions.sm, surface),
    toast: build(dimensions.toast, surface),
    md: build(dimensions.md, surface),
    hero: build(dimensions.hero, surface),
  };
}

const stylesBySize = { canvas: buildAll('canvas'), card: buildAll('surface-1') };

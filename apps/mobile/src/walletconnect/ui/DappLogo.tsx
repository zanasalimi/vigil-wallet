import { Image, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { theme } from '../../theme';
import { dappLogo } from '../dappLogos';

export const dappLogoSizes = ['chip', 'row', 'hero'] as const;
export type DappLogoSize = (typeof dappLogoSizes)[number];

export interface DappLogoProps {
  /** The address that was checked, not the name the app calls itself. */
  host: string;
  /** `chip` (28) sits in the domain chip, `row` (44) in a list, `hero` (64) heads a sheet. */
  size?: DappLogoSize;
}

// Sizes and corners come from the design's logo tiles.
const dimensions: Readonly<Record<DappLogoSize, { side: number; radius: number }>> = {
  chip: { side: 28, radius: theme.radius.xs },
  row: { side: 44, radius: theme.radius.sm },
  hero: { side: 64, radius: theme.radius.row },
};

function initial(host: string): string {
  const bare = host.replace(/^www\./u, '');
  return (Array.from(bare.trim())[0] ?? '?').toUpperCase();
}

/** A rounded tile with the site's own logo, or its first letter when Vigil has none. Decorative. */
export function DappLogo({ host, size = 'row' }: DappLogoProps) {
  const { side, radius } = dimensions[size];
  const logo = dappLogo(host);
  return (
    <View
      testID="dapp-logo"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.tile, { height: side, width: side, borderRadius: radius }]}
    >
      {logo === undefined ? (
        <AppText variant={size === 'hero' ? 'title-2' : 'headline'} weight="600" color="secondary">
          {initial(host)}
        </AppText>
      ) : (
        <Image testID="dapp-logo-image" source={logo} style={{ height: side, width: side }} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    justifyContent: 'center',
    overflow: 'hidden',
  },
});

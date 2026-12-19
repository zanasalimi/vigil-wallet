import { StyleSheet, View } from 'react-native';

import { walletCopy } from '../copy/wallets';
import { theme } from '../theme';
import { sanitizeDappText } from '../walletconnect/sanitize';
import { AppText } from './AppText';
import { Identicon } from './Identicon';
import { identiconSizes } from './metrics';

export const walletChipKinds = ['derived', 'imported', 'watch'] as const;
export type WalletChipKind = (typeof walletChipKinds)[number];

export interface WalletChipProps {
  name: string;
  address: string;
  kind: WalletChipKind;
  testID?: string;
}

/** The names the user typed are shown whole, so the limit is only a guard against a name that is not the core's. */
const nameLimit = 96;

/**
 * Says which wallet a screen is about. It never takes a press and never stands in for the address: the
 * name is a label the user typed, so it is cleaned like any other text from outside, and the identicon
 * only helps tell your own wallets apart.
 */
export function WalletChip({ name, address, kind, testID = 'wallet-chip' }: WalletChipProps) {
  const shown = sanitizeDappText(name, nameLimit);
  const kindWord = kind === 'derived' ? null : walletCopy.chip[kind];
  return (
    <View
      testID={testID}
      accessible
      accessibilityLabel={kind === 'derived' ? shown : `${shown}, ${walletCopy.kind[kind]}`}
      style={styles.chip}
    >
      <Identicon address={address} size={identiconSizes.chip} />
      <AppText variant="footnote" weight="600" style={styles.name} importantForAccessibility="no">
        {shown}
      </AppText>
      {kindWord === null ? null : (
        <AppText variant="label" color="secondary" weight="500" importantForAccessibility="no">
          {`\u00b7 ${kindWord}`}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['1.75'],
    maxWidth: '100%',
    minHeight: theme.size['wallet-chip'],
    paddingLeft: theme.space['0.75'],
    paddingRight: theme.space['3'],
    paddingVertical: theme.space['0.75'],
  },
  // The name wraps instead of being cut, so a long one is still read in full.
  name: { flexShrink: 1 },
});

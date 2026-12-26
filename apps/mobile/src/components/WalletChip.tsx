import { Pressable, StyleSheet, View } from 'react-native';

import { walletCopy } from '../copy/wallets';
import { theme } from '../theme';
import { sanitizeDappText } from '../walletconnect/sanitize';
import { AppText } from './AppText';
import { haptic } from './haptics';
import { Icon } from './Icon';
import { Identicon } from './Identicon';
import { hitSlopFor, identiconSizes } from './metrics';

export const walletChipKinds = ['derived', 'imported', 'watch'] as const;
export type WalletChipKind = (typeof walletChipKinds)[number];

export interface WalletChipProps {
  name: string;
  address: string;
  kind: WalletChipKind;
  /** Makes the chip a button that changes the wallet: it grows a chevron and a spoken label. */
  onPress?: () => void;
  /** What a screen reader says for a pressable chip, such as "Apps for Main. Change wallet". */
  pressLabel?: string;
  testID?: string;
}

/** The names the user typed are shown whole, so the limit is only a guard against a name that is not the core's. */
const nameLimit = 96;
// The kit's chip is 30 high; the press area still reaches the touch minimum.
const kitChipHeight = 30;

/**
 * Says which wallet a screen is about. The name is a label the user typed, so it is cleaned like any
 * other text from outside, and the identicon only helps tell your own wallets apart. It takes a press
 * only where the screen lets the person change the wallet, and never stands in for the address.
 */
export function WalletChip({
  name,
  address,
  kind,
  onPress,
  pressLabel,
  testID = 'wallet-chip',
}: WalletChipProps) {
  const shown = sanitizeDappText(name, nameLimit);
  const kindWord = kind === 'derived' ? null : walletCopy.chip[kind];
  const spoken = kind === 'derived' ? shown : `${shown}, ${walletCopy.kind[kind]}`;
  const face = (
    <>
      <Identicon address={address} size={identiconSizes.chip} />
      <AppText variant="footnote" weight="600" style={styles.name} importantForAccessibility="no">
        {shown}
      </AppText>
      {kindWord === null ? null : (
        <AppText variant="label" color="secondary" weight="500" importantForAccessibility="no">
          {`\u00b7 ${kindWord}`}
        </AppText>
      )}
      {onPress === undefined ? null : (
        <Icon name="chevD" size={theme.size['icon-sm']} color={theme.color.text.secondary} />
      )}
    </>
  );
  if (onPress === undefined) {
    return (
      <View testID={testID} accessible accessibilityLabel={spoken} style={styles.chip}>
        {face}
      </View>
    );
  }
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={pressLabel ?? spoken}
      hitSlop={hitSlopFor(kitChipHeight)}
      onPress={() => {
        haptic('selection');
        onPress();
      }}
      style={[styles.chip, styles.pressable]}
    >
      {face}
    </Pressable>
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
  // The kit tightens the right side so the chevron sits close to the words.
  pressable: { paddingRight: theme.space['2'] },
  // The name wraps instead of being cut, so a long one is still read in full.
  name: { flexShrink: 1 },
});

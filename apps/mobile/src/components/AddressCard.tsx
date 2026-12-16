import { StyleSheet, View } from 'react-native';

import { shortAddress } from '../approvals/rows';
import { theme } from '../theme';
import { AppText } from './AppText';
import { IconButton } from './IconButton';
import { Identicon } from './Identicon';
import { identiconSmall } from './metrics';

// The kit's card row is 60 points tall inside 6 points of padding.
const rowHeight = 60 + 6 * 2;

export interface AddressCardProps {
  address: string;
  /** A line under the address, such as where it works. */
  note: string;
  /** The name of the copy button for a screen reader. */
  copyLabel: string;
  onCopy: () => void;
  testID?: string;
}

/**
 * One address on a card: a dot identicon, the address shortened and a small copy button. The
 * card is read as one line with the whole address, so a screen reader never says half of it.
 */
export function AddressCard({
  address,
  note,
  copyLabel,
  onCopy,
  testID = 'address-card',
}: AddressCardProps) {
  return (
    <View testID={testID} style={styles.card}>
      <View accessible accessibilityLabel={`Address ${address}. ${note}`} style={styles.identity}>
        <Identicon address={address} size={identiconSmall} />
        <View style={styles.text}>
          <AppText variant="row-title" weight="600" numberOfLines={1} style={styles.figures}>
            {shortAddress(address)}
          </AppText>
          <AppText variant="subhead" color="secondary" weight="400" numberOfLines={1}>
            {note}
          </AppText>
        </View>
      </View>
      <IconButton icon="copy" label={copyLabel} size="sm" onPress={onCopy} testID="address-copy" />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    flexDirection: 'row',
    gap: theme.space['3.5'],
    minHeight: rowHeight,
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['1.5'],
  },
  identity: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: theme.space['3.5'] },
  text: { flex: 1, gap: theme.space['0.5'] },
  figures: { fontVariant: ['tabular-nums'] },
});

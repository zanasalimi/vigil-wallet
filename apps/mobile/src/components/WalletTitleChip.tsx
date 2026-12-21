import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { WalletChip, type WalletChipProps } from './WalletChip';

/**
 * The wallet a list belongs to, set under its large title. It is a label, not a switch: the wallet
 * is changed on Home only, so the chip takes no press.
 */
export function WalletTitleChip(props: Omit<WalletChipProps, 'onPress' | 'pressLabel'>) {
  return (
    <View testID="wallet-title-chip" style={styles.row}>
      <WalletChip {...props} />
    </View>
  );
}

const styles = StyleSheet.create({
  // No negative top margin: the chip is the first thing in a scroll view, which clips anything above its edge.
  row: { marginBottom: theme.space['3.5'] },
});

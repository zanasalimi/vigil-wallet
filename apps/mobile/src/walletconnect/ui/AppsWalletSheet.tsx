import { StyleSheet, View } from 'react-native';

import type { Wallet, WalletId } from '../../../modules/signer';
import { AppText } from '../../components/AppText';
import { Identicon } from '../../components/Identicon';
import { RadioCard } from '../../components/RadioCard';
import { Sheet } from '../../components/Sheet';
import { identiconSizes } from '../../components/metrics';
import { sanitizeDappText } from '../sanitize';
import { theme } from '../../theme';
import { appsCopy } from '../copy';

export interface AppsWalletSheetProps {
  visible: boolean;
  wallets: readonly Wallet[];
  selected: WalletId;
  /** How many apps each wallet has, by wallet. */
  counts: ReadonlyMap<WalletId, number>;
  onPick: (wallet: Wallet) => void;
  onDismiss: () => void;
}

/** "Show apps for": each wallet with its app count, and why an app only ever belongs to one. */
export function AppsWalletSheet({
  visible,
  wallets,
  selected,
  counts,
  onPick,
  onDismiss,
}: AppsWalletSheetProps) {
  return (
    <Sheet
      visible={visible}
      title={appsCopy.wallet.sheetTitle}
      onDismiss={onDismiss}
      testID="apps-wallet-sheet"
    >
      <View style={styles.body}>
        <View style={styles.list} accessibilityRole="radiogroup">
          {wallets.map((wallet) => (
            <RadioCard
              key={wallet.id}
              variant="compact"
              title={sanitizeDappText(wallet.name, 96)}
              subtitle={appsCopy.wallet.count(counts.get(wallet.id) ?? 0)}
              leading={<Identicon address={wallet.address} size={identiconSizes.menu} />}
              selected={wallet.id === selected}
              onSelect={() => {
                onPick(wallet);
              }}
              testID={`apps-wallet-${String(wallet.id)}`}
            />
          ))}
        </View>
        <AppText variant="footnote" color="secondary">
          {appsCopy.wallet.note}
        </AppText>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['3'] },
  list: { gap: theme.space['2'] },
});

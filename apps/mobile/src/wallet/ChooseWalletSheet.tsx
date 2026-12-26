import { StyleSheet, View } from 'react-native';

import type { Wallet, WalletId } from '../../modules/signer';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Identicon } from '../components/Identicon';
import { Row } from '../components/Row';
import { Sheet } from '../components/Sheet';
import { identiconSizes } from '../components/metrics';
import { chooseCopy } from '../copy/addWallet';
import { walletCopy } from '../copy/wallets';
import { theme } from '../theme';
import { chooseNote, eligibleFor, ownerEmptyCase, type ChooseVariant } from './chooseWallet';
import { menuRowsOf, type AmountView } from './menuRows';
import type { VaultEntry } from './vaultEntries';

export interface ChooseWalletSheetProps {
  visible: boolean;
  variant: ChooseVariant;
  wallets: readonly Wallet[];
  /** Pre-focused, except when removing. */
  lastSigning: WalletId;
  limit: number;
  keysExhausted: boolean;
  amountOf: (entry: Wallet | VaultEntry) => AmountView;
  onPick: (wallet: Wallet) => void;
  onClose: () => void;
  /** `owner` with no free wallet: add one, and the flow continues with it. */
  onAddWallet: () => void;
  /** `owner` with no free wallet and a full list: pick one to remove. */
  onChooseRemove: () => void;
}

/** "Which wallet?" for the flows that need one. The caller skips it when exactly one wallet fits. */
export function ChooseWalletSheet({
  visible,
  variant,
  wallets,
  lastSigning,
  limit,
  keysExhausted,
  amountOf,
  onPick,
  onClose,
  onAddWallet,
  onChooseRemove,
}: ChooseWalletSheetProps) {
  const eligible = eligibleFor(variant, wallets);
  const note = chooseNote(variant, wallets);
  const empty = variant === 'owner' && eligible.length === 0;
  const emptyCase = ownerEmptyCase(wallets.length, limit, keysExhausted);
  const rows = menuRowsOf({
    wallets: eligible,
    vaults: [],
    selection: { kind: 'wallet', id: lastSigning },
    amountOf,
    offline: false,
  });

  return (
    <Sheet
      visible={visible}
      title={empty ? chooseCopy.empty.title : chooseCopy.titles[variant]}
      onDismiss={onClose}
      testID="choose-wallet-sheet"
      actions={
        <View style={styles.actions}>
          {empty && emptyCase === 'room' ? (
            <Button label={chooseCopy.empty.add} onPress={onAddWallet} testID="choose-add" />
          ) : null}
          {empty && emptyCase === 'full' ? (
            <Button
              label={chooseCopy.empty.chooseRemove}
              onPress={onChooseRemove}
              testID="choose-remove"
            />
          ) : null}
          <Button
            label={chooseCopy.cancel}
            variant={empty && emptyCase !== 'exhausted' ? 'ghost' : 'secondary'}
            onPress={onClose}
            testID="choose-cancel"
          />
        </View>
      }
    >
      <View style={styles.body}>
        {empty ? (
          <AppText color="secondary">
            {emptyCase === 'room'
              ? chooseCopy.empty.room
              : emptyCase === 'full'
                ? chooseCopy.empty.full(limit)
                : chooseCopy.empty.exhausted}
          </AppText>
        ) : (
          <>
            <AppText color="secondary">
              {variant === 'remove' ? chooseCopy.removeLine : chooseCopy.line}
            </AppText>
            <View style={styles.list}>
              {eligible.map((wallet, index) => {
                const row = rows[index];
                const selected = variant !== 'remove' && wallet.id === lastSigning;
                return (
                  <Row
                    key={wallet.id}
                    variant="contact"
                    title={wallet.name}
                    subtitle={row?.subtitle ?? ''}
                    leading={<Identicon address={wallet.address} size={identiconSizes.menu} />}
                    spokenContext={selected ? walletCopy.row.selected : ''}
                    onPress={() => {
                      onPick(wallet);
                    }}
                    testID={`choose-row-${String(wallet.id)}`}
                  />
                );
              })}
            </View>
            {note === null ? null : (
              <AppText variant="footnote" color="secondary" testID="choose-note">
                {note}
              </AppText>
            )}
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['3'] },
  list: { gap: theme.space['1'] },
  actions: { gap: theme.space['3'] },
});

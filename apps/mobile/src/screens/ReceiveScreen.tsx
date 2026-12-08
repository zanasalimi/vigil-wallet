import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { QrCode } from '../components/QrCode';
import { Sheet } from '../components/Sheet';
import { Toast } from '../components/Toast';
import { copy } from '../copy/copy';
import { isBackedUp } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useActiveChain, useEnabledChains, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { setActiveChain } from '../wallet/settings';
import { Screen } from './Screen';

export interface ReceiveScreenProps {
  account: WalletAccount;
  onBackUp: () => void;
  onBack: () => void;
}

export function ReceiveScreen({ account, onBackUp, onBack }: ReceiveScreenProps) {
  const wallet = useWallet();
  const chain = useActiveChain();
  const chains = useEnabledChains();
  const backedUp = useStore(wallet.persona, (data) => isBackedUp(data.backup));
  const seen = useStore(wallet.persona, (data) => data.receiveBackupSheetSeen);
  const [copied, setCopied] = useState(false);
  const testnet = chain.mode === 'testnet';

  return (
    <Screen title={copy.receive.title} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        {chains.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chips}
            testID="receive-network-picker"
          >
            {chains.map((entry) => (
              <Chip
                key={entry.id}
                label={entry.name}
                selected={entry.id === chain.id}
                onPress={() => {
                  wallet.settings.set((value) => setActiveChain(value, entry.id));
                }}
              />
            ))}
          </ScrollView>
        ) : null}

        <View style={styles.qr}>
          <QrCode
            value={account.address}
            label={`Address QR code for ${account.name}`}
            testID="receive-qr"
          />
        </View>
        <AddressText address={account.address} testID="receive-address" />
        {testnet ? <Badge variant="warning" label={copy.receive.testnetBadge} /> : null}
        <AppText variant="footnote" color="secondary" style={styles.note}>
          {testnet ? copy.receive.testnetWarning : copy.receive.sameAddress(chain.name)}
        </AppText>

        <View style={styles.actions}>
          <Button
            label={copy.receive.copy}
            testID="receive-copy"
            onPress={() => {
              void wallet.platform.copyText(account.address).then(() => {
                setCopied(true);
              });
            }}
          />
          <Button
            variant="secondary"
            label={copy.receive.share}
            testID="receive-share"
            onPress={() => {
              void wallet.platform.shareText(account.address);
            }}
          />
        </View>
      </ScrollView>

      <Sheet
        visible={!backedUp && !seen}
        title={copy.receive.backupTitle}
        onDismiss={() => {
          wallet.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
        }}
        actions={
          <>
            <Button label={copy.receive.backupAction} onPress={onBackUp} />
            <Button
              variant="ghost"
              label={copy.receive.backupLater}
              onPress={() => {
                wallet.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
              }}
            />
          </>
        }
      >
        <AppText>{copy.receive.backupBody}</AppText>
      </Sheet>

      <Toast
        visible={copied}
        message={copy.receive.copied}
        onDismiss={() => {
          setCopied(false);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    alignItems: 'center',
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
  chips: { gap: theme.space['2'] },
  qr: { paddingTop: theme.space['4'] },
  note: { textAlign: 'center' },
  actions: { width: '100%', gap: theme.space['3'] },
});

import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { GuardianMark } from '../components/GuardianMark';
import { Icon } from '../components/Icon';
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
            accessibilityRole="radiogroup"
            accessibilityLabel={copy.common.network}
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
          {/* The code survives this cover: it hides about 5% of the area, well inside the error margin. */}
          <View style={styles.cover} pointerEvents="none">
            <GuardianMark size="badge" mood={copied ? 'happy' : 'idle'} decorative />
          </View>
        </View>
        <View style={styles.identity}>
          <AppText variant="headline">{account.name}</AppText>
          <AddressText address={account.address} align="center" testID="receive-address" />
        </View>

        <View style={styles.actions}>
          <Button
            label={copy.receive.copy}
            size="md"
            width="auto"
            variant="secondary"
            icon={
              <Icon name="copy" size={theme.size['icon-sm']} color={theme.color.text.primary} />
            }
            testID="receive-copy"
            onPress={() => {
              wallet.clipboard.remember(account.address);
              void wallet.platform.copyText(account.address).then(() => {
                setCopied(true);
              });
            }}
          />
          <Button
            variant="secondary"
            size="md"
            width="auto"
            label={copy.receive.share}
            icon={
              <Icon name="share" size={theme.size['icon-sm']} color={theme.color.text.primary} />
            }
            testID="receive-share"
            onPress={() => {
              void wallet.platform.shareText(account.address);
            }}
          />
        </View>

        <View style={styles.banners}>
          {testnet ? (
            <Banner
              variant="warning"
              title={copy.receive.testnetBadge}
              message={copy.receive.testnetWarning}
            />
          ) : null}
          <Banner
            variant="info"
            title={copy.receive.worksEverywhere}
            message={copy.receive.sameAddress(chain.name)}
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

const cover = theme.size['button-md'];

const styles = StyleSheet.create({
  content: {
    alignItems: 'center',
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
  chips: { gap: theme.space['2'] },
  qr: { alignItems: 'center', justifyContent: 'center', paddingTop: theme.space['4'] },
  cover: {
    alignItems: 'center',
    backgroundColor: theme.color.background.canvas,
    borderColor: theme.color.text.primary,
    borderRadius: theme.radius.sm,
    borderWidth: theme.space['1'],
    height: cover,
    justifyContent: 'center',
    marginTop: theme.space['4'],
    position: 'absolute',
    width: cover,
  },
  identity: { alignItems: 'center', gap: theme.space['1'] },
  actions: { flexDirection: 'row', gap: theme.space['2.5'] },
  banners: { alignSelf: 'stretch', gap: theme.space['2.5'], paddingTop: theme.space['2'] },
});

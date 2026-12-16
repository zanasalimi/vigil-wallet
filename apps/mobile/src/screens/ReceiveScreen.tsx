import { useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { NetworkPill } from '../components/NetworkPill';
import { GuardianMark } from '../components/GuardianMark';
import { Icon } from '../components/Icon';
import { ProgressLine } from '../components/ProgressLine';
import { QrCode } from '../components/QrCode';
import { Skeleton } from '../components/Skeleton';
import { Toast } from '../components/Toast';
import { useSlowOp } from '../components/useSlowOp';
import { componentCopy } from '../copy/components';
import { copy } from '../copy/copy';
import { isBackedUp } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useActiveChain, useEnabledChains, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { setActiveChain } from '../wallet/settings';
import { BackupWarningSheet } from './BackupWarningSheet';
import { Screen } from './Screen';

export interface ReceiveScreenProps {
  /** Null while the signer is still deriving the address. */
  account: WalletAccount | null;
  /** The derivation ended without an address, so the way out shows at once. */
  failed?: boolean;
  onRetry?: () => void;
  onBackUp: () => void;
  onBack: () => void;
}

export function ReceiveScreen({
  account,
  failed = false,
  onRetry,
  onBackUp,
  onBack,
}: ReceiveScreenProps) {
  const wallet = useWallet();
  const chain = useActiveChain();
  const chains = useEnabledChains();
  const { width } = useWindowDimensions();
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const backedUp = useStore(wallet.persona, (data) => isBackedUp(data.backup));
  const seen = useStore(wallet.persona, (data) => data.receiveBackupSheetSeen);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const waiting = useSlowOp({ running: account === null && !failed, attempt });
  const testnet = chain.mode === 'testnet';
  const qrSide = Math.min(theme.size['qr-code'], width - theme.space['screen-gutter'] * 2);

  const markSeen = () => {
    wallet.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
  };
  const retry = () => {
    setAttempt((value) => value + 1);
    onRetry?.();
  };

  return (
    <Screen title={copy.receive.title} onBack={onBack} leading="close">
      <ScrollView contentContainerStyle={styles.content}>
        {chains.length > 1 ? (
          <NetworkPill
            testID="receive-network-picker"
            label={copy.receive.network}
            heading={copy.receive.networkMenuHeading}
            closeLabel={componentCopy.close}
            selectedId={chain.id}
            networks={chains.map((entry) => ({
              id: entry.id,
              name: entry.name,
              symbol: entry.viem.nativeCurrency.symbol,
            }))}
            onSelect={(id) => {
              wallet.settings.set((value) => setActiveChain(value, id));
            }}
          />
        ) : null}

        {account === null ? (
          <View style={styles.waiting}>
            <View
              style={styles.qr}
              accessible
              accessibilityState={{ busy: !failed }}
              accessibilityLabel={copy.common.loading}
            >
              <Skeleton width={qrSide} height={qrSide} radius="lg" />
            </View>
            <ProgressLine
              phase={failed ? 'stuck' : waiting}
              words={copy.receive.gettingAddress}
              actions={[{ label: componentCopy.slowOp.tryAgain, onPress: retry }]}
            />
          </View>
        ) : (
          <>
            <View style={styles.qr}>
              <QrCode value={account.address} label={copy.receive.qrLabel} testID="receive-qr" />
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
                  <Icon
                    name="share"
                    size={theme.size['icon-sm']}
                    color={theme.color.text.primary}
                  />
                }
                testID="receive-share"
                onPress={() => {
                  void wallet.platform.shareText(account.address);
                }}
              />
            </View>
          </>
        )}

        <View style={styles.notes}>
          {account === null ? null : (
            <Banner
              variant="info"
              title={copy.receive.worksEverywhereTitle}
              message={copy.receive.worksEverywhereBody(chain.name)}
              testID="receive-works-everywhere"
            />
          )}
          {testnet ? (
            <Banner
              variant="warning"
              title={copy.receive.testModeTitle}
              message={copy.receive.testModeBody}
              testID="receive-test-mode"
            />
          ) : null}
          {offline ? (
            <AppText
              variant="footnote"
              color="secondary"
              style={styles.center}
              testID="receive-offline"
            >
              {copy.receive.offline}
            </AppText>
          ) : null}
        </View>
      </ScrollView>

      <BackupWarningSheet
        visible={account !== null && !backedUp && !seen}
        onBackUp={() => {
          markSeen();
          onBackUp();
        }}
        onLater={markSeen}
      />

      <Toast
        visible={copied}
        kind="success"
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
  waiting: { alignItems: 'center', alignSelf: 'stretch', gap: theme.space['3'] },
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
  center: { textAlign: 'center' },
  actions: { flexDirection: 'row', gap: theme.space['2.5'] },
  notes: { alignSelf: 'stretch', gap: theme.space['2.5'], paddingTop: theme.space['2'] },
});

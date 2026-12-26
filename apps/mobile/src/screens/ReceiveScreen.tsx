import { useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { AddressLine } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { AssetPill } from '../components/AssetPill';
import { AssetSheet } from '../components/AssetSheet';
import { GuardianMark } from '../components/GuardianMark';
import { Icon } from '../components/Icon';
import { ProgressLine } from '../components/ProgressLine';
import { QrCode } from '../components/QrCode';
import { Skeleton } from '../components/Skeleton';
import { Toast } from '../components/Toast';
import { useSlowOp } from '../components/useSlowOp';
import { settle } from '../components/motion';
import { stampIn } from '../motion/rise';
import { assetSheetCopy } from '../copy/assetSheet';
import { supportedChains } from '../chains/chains';
import { receiveAssets, receiveNote, receiveRows, receiveSections } from '../receive/assets';
import { componentCopy } from '../copy/components';
import { walletCopy } from '../copy/wallets';
import { copy } from '../copy/copy';
import { isBackedUp } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useActiveChain, useEnabledChains, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { BackupWarningSheet } from './BackupWarningSheet';
import { Screen } from './Screen';

export interface ReceiveScreenProps {
  /** Null while the signer is still deriving the address. */
  account: WalletAccount | null;
  /** The derivation ended without an address, so the way out shows at once. */
  failed?: boolean;
  /** A watched address has no key on this phone, so there is nothing to receive for. */
  watchOnly?: boolean;
  /** Set when the address is a vault's: the note says that money sent there waits before it can leave. */
  vaultNote?: { title: string; message: string };
  /** The network to start on when the money is wanted on one; the active network otherwise. */
  chainId?: number;
  /** A vault exists on one network only; the same address elsewhere is not the vault, so only this one is offered. */
  onlyChainId?: number;
  onRetry?: () => void;
  onBackUp: () => void;
  onBack: () => void;
}

export function ReceiveScreen({
  account: given,
  failed: givenFailed = false,
  watchOnly = false,
  vaultNote,
  chainId,
  onlyChainId,
  onRetry,
  onBackUp,
  onBack,
}: ReceiveScreenProps) {
  const wallet = useWallet();
  const chain = useActiveChain();
  const enabled = useEnabledChains();
  const chains = useMemo(
    () =>
      onlyChainId === undefined
        ? enabled
        : supportedChains.filter((entry) => entry.id === onlyChainId),
    [enabled, onlyChainId],
  );
  // A vault on a network this build does not know shows no address: under any other network it
  // would not be the vault.
  const unknownChain = onlyChainId !== undefined && chains.length === 0;
  const account = unknownChain ? null : given;
  const failed = givenFailed || unknownChain;
  const { width } = useWindowDimensions();
  const backedUp = useStore(wallet.persona, (data) => isBackedUp(data.backup));
  const seen = useStore(wallet.persona, (data) => data.receiveBackupSheetSeen);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const waiting = useSlowOp({ running: account === null && !failed, attempt });
  const assets = useMemo(() => receiveAssets(chains), [chains]);
  const rows = useMemo(() => receiveRows(assets), [assets]);
  const networks = useMemo(
    () => chains.map((entry) => ({ id: entry.id, name: entry.name })),
    [chains],
  );
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Nothing picked yet means the active network's own coin. The pick stays on this screen: the
  // active network is the person's choice for Home and Send, and looking up an address must not move it.
  const asset =
    assets.find((entry) => entry.id === pickedId) ??
    assets.find(
      (entry) => entry.chainId === (onlyChainId ?? chainId ?? chain.id) && entry.native,
    ) ??
    assets[0];
  const [cheerful, setCheerful] = useState(false);
  const cheer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nod = useSharedValue(1);
  const nodStyle = useAnimatedStyle(() => ({ transform: [{ scale: nod.value }] }));
  const qrSide = Math.min(theme.size['qr-code'], width - theme.space['screen-gutter'] * 2);

  const markSeen = () => {
    wallet.persona.set((data) => ({ ...data, receiveBackupSheetSeen: true }));
  };
  // The address is the same on every network, so the code does not change: it nods and the mark smiles.
  const pickAsset = (id: string) => {
    const next = assets.find((entry) => entry.id === id);
    if (next === undefined) return;
    setPickedId(id);
    setPicking(false);
    nod.value = 0.97;
    nod.value = settle(1, 'bouncy');
    setCheerful(true);
    if (cheer.current !== null) clearTimeout(cheer.current);
    cheer.current = setTimeout(() => {
      setCheerful(false);
    }, cheerfulMs);
  };
  const retry = () => {
    setAttempt((value) => value + 1);
    onRetry?.();
  };

  return (
    <Screen title={copy.receive.title} onBack={onBack} leading="close">
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        {asset !== undefined ? (
          <AssetPill
            testID="receive-network-picker"
            symbol={asset.symbol}
            chainId={asset.chainId}
            address={asset.address}
            network={asset.chainName}
            label={assetSheetCopy.choose(asset.symbol, asset.chainName)}
            expanded={picking}
            onPress={() => {
              setPicking(true);
            }}
          />
        ) : null}

        {watchOnly ? (
          <AppText color="secondary" testID="receive-watch-only">
            {walletCopy.watchOnlyLine}
          </AppText>
        ) : account === null ? (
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
              align="center"
              actions={[{ label: componentCopy.slowOp.tryAgain, onPress: retry }]}
            />
          </View>
        ) : (
          <>
            <Animated.View style={[styles.qr, nodStyle]}>
              <QrCode
                value={account.address}
                label={copy.receive.qrLabel}
                testID="receive-qr"
                centre={
                  <View style={styles.qrEyes}>
                    <GuardianMark
                      size="badge"
                      mood={copied || cheerful ? 'happy' : 'idle'}
                      decorative
                    />
                  </View>
                }
              />
            </Animated.View>
            <View style={styles.identity}>
              <AppText variant="headline">{account.name}</AppText>
              <AddressLine address={account.address} testID="receive-address" />
            </View>

            <View style={styles.actions}>
              <Button
                label={copied ? copy.receive.copiedLabel : copy.receive.copy}
                size="md"
                width="auto"
                compact
                variant="secondary"
                icon={
                  <Animated.View key={copied ? 'done' : 'ready'} entering={stampIn}>
                    <Icon
                      name={copied ? 'check' : 'copy'}
                      size={theme.size['icon-sm']}
                      color={theme.color.text.primary}
                    />
                  </Animated.View>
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
                compact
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
          {account === null ? null : vaultNote !== undefined ? (
            <Banner
              variant="info"
              title={vaultNote.title}
              message={vaultNote.message}
              testID="receive-vault-note"
            />
          ) : (
            <Banner
              variant="info"
              title={copy.receive.worksEverywhereTitle}
              message={
                asset === undefined
                  ? chain.viem.testnet === true
                    ? copy.receive.testNote(chain.name)
                    : copy.receive.mainNote(chain.name)
                  : receiveNote(asset)
              }
              testID="receive-works-everywhere"
            />
          )}
        </View>
      </ScrollView>

      <AssetSheet
        visible={picking}
        mode="receive"
        rows={rows}
        sections={receiveSections}
        networks={networks}
        selectedId={asset?.id ?? null}
        initialNetworkId={null}
        onSelect={pickAsset}
        onDismiss={() => {
          setPicking(false);
        }}
      />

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

/** How long the mark keeps smiling after a pick, as in the kit. */
const cheerfulMs = 1100;

const styles = StyleSheet.create({
  content: {
    alignItems: 'center',
    paddingHorizontal: theme.space['screen-gutter'],
    paddingTop: theme.space['4.5'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4.5'],
  },
  waiting: { alignItems: 'center', alignSelf: 'stretch', gap: theme.space['3'] },
  qr: { alignItems: 'center', justifyContent: 'center' },
  // The smallest mark still fills the centre plate; the kit leaves dark room around the eyes.
  qrEyes: { transform: [{ scale: 0.8 }] },
  identity: { alignItems: 'center', gap: theme.space['1'] },
  actions: { flexDirection: 'row', gap: theme.space['2.5'] },
  notes: { alignSelf: 'stretch', gap: theme.space['2.5'], paddingTop: theme.space['2'] },
});

import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getAddress, type Address } from 'viem';

import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { QrCode } from '../components/QrCode';
import { Toast } from '../components/Toast';
import { secondWalletCopy } from '../copy/settings';
import { useSecureScreen } from '../shell/useSecureScreen';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from './Screen';

type Lookup = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; address: Address };

/**
 * The address the second password opens, derived on this phone. It shows nothing else: no
 * balance, no history and no request, so it works the same offline and in both wallets.
 */
export function SecondWalletScreen({ onBack }: { onBack: () => void }) {
  const { native, vault, platform } = useWallet();
  useSecureScreen(vault);
  const [lookup, setLookup] = useState<Lookup>({ status: 'loading' });
  const [qr, setQr] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    setLookup({ status: 'loading' });
    if (native.decoyAddress === null) {
      setLookup({ status: 'failed' });
      return;
    }
    native
      .decoyAddress(0)
      .then((address) => {
        setLookup({ status: 'ready', address: getAddress(address) });
      })
      .catch(() => {
        setLookup({ status: 'failed' });
      });
  }, [native]);

  useEffect(load, [load]);

  return (
    <Screen title={secondWalletCopy.title} onBack={onBack}>
      {lookup.status === 'failed' ? (
        <EmptyState
          title={secondWalletCopy.unavailable}
          body={secondWalletCopy.unavailableBody}
          actionLabel={secondWalletCopy.retry}
          onAction={load}
        />
      ) : lookup.status === 'ready' ? (
        <ScrollView contentContainerStyle={styles.content}>
          <AppText color="secondary">{secondWalletCopy.body}</AppText>
          <AddressText address={lookup.address} testID="second-wallet-address" />
          <View style={styles.actions}>
            <Button
              label={secondWalletCopy.copy}
              variant="secondary"
              width="fill"
              onPress={() => {
                void platform.copyText(lookup.address).then(() => {
                  setToast(secondWalletCopy.copied);
                });
              }}
            />
            <Button
              label={qr ? secondWalletCopy.hideQr : secondWalletCopy.showQr}
              variant="ghost"
              width="fill"
              onPress={() => {
                setQr((value) => !value);
              }}
            />
          </View>
          {qr ? (
            <View style={styles.qr}>
              <QrCode
                value={lookup.address}
                label={secondWalletCopy.body}
                testID="second-wallet-qr"
              />
            </View>
          ) : null}
          <AppText color="secondary">{secondWalletCopy.guidance}</AppText>
          <Banner variant="warning" title={secondWalletCopy.warning} message="" />
        </ScrollView>
      ) : null}
      <Toast
        visible={toast !== null}
        message={toast ?? ''}
        onDismiss={() => {
          setToast(null);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
    gap: theme.space['4'],
  },
  actions: { flexDirection: 'row', gap: theme.space['3'] },
  qr: { alignItems: 'center' },
});

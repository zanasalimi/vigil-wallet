import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getAddress, type Address } from 'viem';

import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { CheckRow, type CheckState } from '../components/CheckRow';
import { EmptyState } from '../components/EmptyState';
import { QrCode } from '../components/QrCode';
import { Sheet } from '../components/Sheet';
import { duressCopy } from '../copy/duress';
import { useActivity } from '../history/useActivity';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { Screen } from '../screens/Screen';
import { readiness } from './readiness';

export interface DecoyScreenProps {
  onBack: () => void;
  /** Opens the standard Send with this address as the recipient. */
  onSend: (recipient: Address) => void;
}

type Lookup = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; address: Address };

/**
 * The second wallet's address, how to fund it and whether it would look used. Both wallets run
 * this same screen; the native layer derives the address from whichever wallet is open.
 */
export function DecoyScreen({ onBack, onSend }: DecoyScreenProps) {
  const { native } = useWallet();
  const [lookup, setLookup] = useState<Lookup>({ status: 'loading' });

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
    <Screen title={duressCopy.screenTitle} onBack={onBack}>
      {lookup.status === 'failed' ? (
        <EmptyState
          title={duressCopy.unavailable}
          body={duressCopy.unavailableBody}
          actionLabel={duressCopy.retry}
          onAction={load}
        />
      ) : lookup.status === 'ready' ? (
        <Funding address={lookup.address} onSend={onSend} />
      ) : null}
    </Screen>
  );
}

function Funding({ address, onSend }: { address: Address; onSend: (to: Address) => void }) {
  const wallet = useWallet();
  const activity = useActivity(address);
  const [confirming, setConfirming] = useState(false);
  const loading = activity.status === 'loading';
  const result = readiness(activity.entries, wallet.nowMs());
  const state = (pass: boolean): CheckState => (loading ? 'loading' : pass ? 'pass' : 'fail');

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <QrCode value={address} label="Address QR code" testID="decoy-qr" />
      <AddressText address={address} align="center" testID="decoy-address" />
      <View style={styles.block}>
        <AppText variant="headline">{duressCopy.receiveTitle}</AppText>
        <AppText variant="body" color="secondary">
          {duressCopy.receiveBody}
        </AppText>
      </View>
      <Button
        label={duressCopy.sendFromWallet}
        variant="secondary"
        onPress={() => {
          setConfirming(true);
        }}
        testID="decoy-send"
      />
      <View style={styles.block}>
        <CheckRow label={duressCopy.readyFunded} state={state(result.funded)} />
        <CheckRow label={duressCopy.readyActivity} state={state(result.active)} />
        <CheckRow label={duressCopy.readyAge} state={state(result.aged)} />
        <AppText variant="footnote" color="secondary">
          {duressCopy.readyAdvice}
        </AppText>
      </View>
      <Sheet
        visible={confirming}
        title={duressCopy.linkTitle}
        onDismiss={() => {
          setConfirming(false);
        }}
        actions={
          <>
            <Button
              label={duressCopy.linkChoose}
              onPress={() => {
                setConfirming(false);
              }}
            />
            <Button
              label={duressCopy.linkSend}
              variant="secondary"
              onPress={() => {
                setConfirming(false);
                onSend(address);
              }}
            />
          </>
        }
      >
        <AppText variant="body" color="secondary">
          {duressCopy.linkBody}
        </AppText>
      </Sheet>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: theme.space['4'], gap: theme.space['4'], alignItems: 'stretch' },
  block: { gap: theme.space['2'] },
});

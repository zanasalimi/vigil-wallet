import { CameraView, useCameraPermissions } from 'expo-camera';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet } from 'react-native';

import { AccountGate } from '../src/screens/AccountGate';
import { cooldownHandoff } from '../src/pairing/handoff';
import { PairingScreen } from '../src/pairing/PairingScreen';
import type { CameraPermission } from '../src/pairing/PairingView';
import { useWallet } from '../src/wallet/context';

export default function PairRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const { role } = useLocalSearchParams<{ role?: string }>();
  const [permission, request] = useCameraPermissions();
  const state: CameraPermission =
    permission === null
      ? 'undetermined'
      : permission.granted
        ? 'granted'
        : permission.canAskAgain
          ? 'undetermined'
          : 'denied';
  const owner = role !== 'guardian';
  // The waiting time comes from the choice made on the vault screen, never from a link or route
  // parameter, so opening this route directly cannot start a pairing for a delay nobody picked.
  const chosen = owner ? cooldownHandoff.peek() : null;
  useEffect(
    () => () => {
      cooldownHandoff.clear();
    },
    [],
  );
  const close = () => {
    router.back();
  };

  if (owner && chosen === null) return <Redirect href="/vault" />;

  return (
    <AccountGate>
      {(account) => (
        <PairingScreen
          role={owner ? 'main' : 'guardian'}
          account={owner && account.signer.kind === 'derived' ? account.signer.index : 0}
          hours={chosen ?? 48}
          permission={state}
          onRequestPermission={() => {
            void request();
          }}
          renderCamera={(onCode) => (
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={(event) => {
                onCode(event.data);
              }}
            />
          )}
          onFinished={(result) => {
            if (result.role === 'main') {
              wallet.pairedGuardian.set({
                guardian: result.guardian as `0x${string}`,
                label: result.guardianLabel,
                salt: result.salt as `0x${string}`,
                hours: result.cooldownSecs === 86_400 ? 24 : 48,
              });
              close();
            }
          }}
          onClose={close}
        />
      )}
    </AccountGate>
  );
}

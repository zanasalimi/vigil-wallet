import { CameraView, useCameraPermissions } from 'expo-camera';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { AccountGate } from '../src/screens/AccountGate';
import { PairingScreen } from '../src/pairing/PairingScreen';
import type { CameraPermission } from '../src/pairing/PairingView';
import type { CooldownHours } from '../src/vaults/types';
import { useWallet } from '../src/wallet/context';

export default function PairRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const { role, hours } = useLocalSearchParams<{ role?: string; hours?: string }>();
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
  const chosen: CooldownHours = hours === '24' ? 24 : 48;
  const close = () => {
    router.back();
  };

  return (
    <AccountGate>
      {(account) => (
        <PairingScreen
          role={owner ? 'main' : 'guardian'}
          account={owner && account.signer.kind === 'derived' ? account.signer.index : 0}
          hours={chosen}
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

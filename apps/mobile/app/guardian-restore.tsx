import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { GuardianRestoreScreen } from '../src/guardian/RestoreScreen';
import type { CameraAccess } from '../src/recovery/VaultSources';
import { AccountGate } from '../src/screens/AccountGate';

export default function GuardianRestoreRoute() {
  const router = useRouter();
  const [permission, request] = useCameraPermissions();
  const camera: CameraAccess = {
    permission:
      permission === null
        ? 'undetermined'
        : permission.granted
          ? 'granted'
          : permission.canAskAgain
            ? 'undetermined'
            : 'denied',
    onRequestPermission: () => {
      void request();
    },
    renderCamera: (onCode) => (
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={(event) => {
          onCode(event.data);
        }}
      />
    ),
  };
  return (
    <AccountGate>
      {(account) => (
        <GuardianRestoreScreen
          account={account}
          camera={camera}
          onClose={() => {
            router.replace('/');
          }}
        />
      )}
    </AccountGate>
  );
}

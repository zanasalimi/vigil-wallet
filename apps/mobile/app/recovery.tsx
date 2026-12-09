import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet } from 'react-native';

import { RecoveryReview } from '../src/recovery/RecoveryReview';
import type { CameraAccess } from '../src/recovery/VaultSources';
import { AccountGate } from '../src/screens/AccountGate';
import { storedCandidates } from '../src/vaults/recovery';
import { useWallet } from '../src/wallet/context';

export default function RecoveryRoute() {
  const router = useRouter();
  const wallet = useWallet();
  // Fixed at the first render: a vault the review keeps must not start a second check of itself.
  const [candidates] = useState(() => storedCandidates(wallet.persona.get()));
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
        <RecoveryReview
          account={account}
          candidates={candidates}
          camera={camera}
          onApprovals={() => {
            router.replace('/approvals');
          }}
          onGuardian={() => {
            router.replace('/');
          }}
          onFinish={() => {
            router.back();
          }}
        />
      )}
    </AccountGate>
  );
}

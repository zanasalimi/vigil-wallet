import { Stack, useLocalSearchParams } from 'expo-router';
import { Linking } from 'react-native';

import { renderQrCamera, useCameraState } from '../src/pairing/camera';
import { PairingScreen } from '../src/vaultbook/pair/PairingScreen';
import { useWallet } from '../src/wallet/context';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

export default function ReplaceRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const camera = useCameraState();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  const vaultId = vault ?? '';
  return (
    <>
      <Stack.Screen options={{ gestureEnabled: false }} />
      <PairingScreen
        kind="replace"
        vaultId={vaultId}
        defaultVaultName="My vault"
        permission={camera.permission}
        onRequestPermission={camera.request}
        onOpenSettings={() => {
          void Linking.openSettings();
        }}
        renderCamera={renderQrCamera}
        readText={() => wallet.platform.readText()}
        shareText={(text) => {
          void wallet.platform.shareText(text);
        }}
        nowMs={wallet.nowMs}
        onClose={() => {
          nav.back();
        }}
        // A replaced guardian has not joined yet, so the next thing is the code to give them. The vault now
        // lives under the pairing with the new guardian.
        onDone={(moved) => {
          nav.replace(withParams('/handover', { vault: moved ?? vaultId }));
        }}
      />
    </>
  );
}

import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { StyleSheet } from 'react-native';

import { ScannerScreen, type CameraPermission } from '../src/screens/send/ScannerScreen';
import { useWallet } from '../src/wallet/context';
import { setActiveChain } from '../src/wallet/settings';

export default function ScanRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const [permission, request] = useCameraPermissions();
  const state: CameraPermission =
    permission === null
      ? 'undetermined'
      : permission.granted
        ? 'granted'
        : permission.canAskAgain
          ? 'undetermined'
          : 'denied';

  return (
    <ScannerScreen
      permission={state}
      onRequestPermission={() => {
        void request();
      }}
      onPaired={() => {
        router.dismissTo('/');
      }}
      onPaste={() => {
        router.dismissTo('/send');
      }}
      onBack={() => {
        router.back();
      }}
      onResult={(outcome) => {
        if (outcome.chainId !== undefined) {
          const chainId = outcome.chainId;
          wallet.settings.set((value) => setActiveChain(value, chainId));
        }
        router.dismissTo({
          pathname: '/send',
          params: {
            ...(outcome.prefill.recipient === undefined
              ? {}
              : { recipient: outcome.prefill.recipient }),
            ...(outcome.prefill.amountText === undefined
              ? {}
              : { amount: outcome.prefill.amountText }),
            ...(typeof outcome.prefill.token === 'string' ? { token: outcome.prefill.token } : {}),
          },
        });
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
    />
  );
}

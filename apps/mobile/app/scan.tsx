import { CameraView } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { useCameraAccess } from '../src/camera/useCameraAccess';
import { ScannerScreen } from '../src/screens/send/ScannerScreen';
import { useWallet } from '../src/wallet/context';
import { setActiveChain } from '../src/wallet/settings';

export default function ScanRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const { access, ready, request } = useCameraAccess();
  const [torchAvailable, setTorchAvailable] = useState(true);

  useEffect(() => {
    // A phone without a usable camera has no torch either, so the toggle goes.
    void CameraView.isAvailableAsync().then(setTorchAvailable);
  }, []);

  return (
    <ScannerScreen
      permission={access}
      ready={ready}
      torchAvailable={torchAvailable}
      onRequestPermission={request}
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
      renderCamera={(onCode, torch, onReady) => (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          onCameraReady={onReady}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={(event) => {
            onCode(event.data);
          }}
        />
      )}
    />
  );
}

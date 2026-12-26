import { CameraView, scanFromURLAsync } from 'expo-camera';
import { File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { StyleSheet } from 'react-native';

import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';
import { discardPickedCopy } from '../src/camera/discardPhoto';
import { readPhotoCode } from '../src/camera/readPhoto';
import { useCameraAccess } from '../src/camera/useCameraAccess';
import { useTorchAvailable } from '../src/camera/useTorchAvailable';
import { ScannerScreen } from '../src/screens/send/ScannerScreen';
import { useWallet } from '../src/wallet/context';
import { setActiveChain } from '../src/wallet/settings';

export default function ScanRoute() {
  const nav = useNav();
  const wallet = useWallet();
  const { access, ready, request } = useCameraAccess();
  const torchAvailable = useTorchAvailable();

  return (
    <ScannerScreen
      permission={access}
      ready={ready}
      torchAvailable={torchAvailable}
      onRequestPermission={request}
      onPaired={() => {
        nav.goTo('/');
      }}
      onName={(name) => {
        nav.goTo(withParams('/send', { recipient: name }));
      }}
      onBack={() => {
        nav.back();
      }}
      onPickPhoto={() =>
        readPhotoCode({
          pick: async () => {
            // The system picker hands over only the photo chosen, so Vigil needs no library access.
            const picked = await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              allowsMultipleSelection: false,
            });
            return picked.canceled ? null : (picked.assets[0]?.uri ?? null);
          },
          scan: async (uri) => (await scanFromURLAsync(uri, ['qr'])).map((code) => code.data),
          discard: (uri) =>
            discardPickedCopy(uri, Paths.cache.uri, (path) => {
              const copy = new File(path);
              if (copy.exists) copy.delete();
            }),
        })
      }
      onResult={(outcome) => {
        if (outcome.chainId !== undefined) {
          const chainId = outcome.chainId;
          wallet.settings.set((value) => setActiveChain(value, chainId));
        }
        nav.goTo(
          withParams('/send', {
            ...(outcome.prefill.recipient === undefined
              ? {}
              : { recipient: outcome.prefill.recipient }),
            ...(outcome.prefill.amountText === undefined
              ? {}
              : { amount: outcome.prefill.amountText }),
            ...(typeof outcome.prefill.token === 'string' ? { token: outcome.prefill.token } : {}),
          }),
        );
      }}
      renderCamera={(onCode, torch, onReady) => (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          enableTorch={torch}
          onCameraReady={onReady}
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={(event) => {
            onCode(event.data, {
              x: event.bounds.origin.x,
              y: event.bounds.origin.y,
              width: event.bounds.size.width,
              height: event.bounds.size.height,
            });
          }}
        />
      )}
    />
  );
}

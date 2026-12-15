import { CameraView, useCameraPermissions } from 'expo-camera';
import { StyleSheet } from 'react-native';

export type CameraPermission = 'undetermined' | 'granted' | 'denied';

/** The camera's permission in the three states the scan screens know, and how to ask. */
export function useCameraState(): { permission: CameraPermission; request: () => void } {
  const [permission, request] = useCameraPermissions();
  const state: CameraPermission =
    permission === null
      ? 'undetermined'
      : permission.granted
        ? 'granted'
        : permission.canAskAgain
          ? 'undetermined'
          : 'denied';
  return {
    permission: state,
    request: () => {
      void request();
    },
  };
}

/** A QR-only preview that reports each decoded text. */
export function renderQrCamera(onCode: (data: string) => void) {
  return (
    <CameraView
      style={StyleSheet.absoluteFill}
      facing="back"
      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
      onBarcodeScanned={(event) => {
        onCode(event.data);
      }}
    />
  );
}

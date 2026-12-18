import { CameraView } from 'expo-camera';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';

import { useCameraAccess } from '../../camera/useCameraAccess';
import { useWallet } from '../context';
import { WatchScanStep } from './WatchScanStep';

export interface WatchScannerProps {
  onAddress: (address: string) => void;
  onPaste: () => void;
}

/** The watch flow's camera step wired to the phone: the system permission and the live preview. */
export function WatchScanner({ onAddress, onPaste }: WatchScannerProps) {
  const wallet = useWallet();
  const { access, ready, request } = useCameraAccess();
  return (
    <WatchScanStep
      access={access}
      ready={ready}
      onRequestPermission={request}
      onOpenSettings={wallet.platform.openSystemSettings}
      onAddress={onAddress}
      onPaste={onPaste}
      renderCamera={(onCode) => (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
          onBarcodeScanned={({ data }) => {
            onCode(data);
          }}
        />
      )}
    />
  );
}

/** What the add-wallet sheet takes to offer scanning on its watch step. */
export const renderWatchScanner = (handlers: WatchScannerProps): ReactNode => (
  <WatchScanner {...handlers} />
);

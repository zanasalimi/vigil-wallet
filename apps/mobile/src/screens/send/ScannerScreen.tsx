import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Announce } from '../../components/Announce';
import { liveRegion } from '../../components/a11y';
import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { copy } from '../../copy/copy';
import { pairingFailureCopy } from '../../walletconnect/copy';
import { interpretScan, type ScanOutcome } from '../../send/scan';
import { theme } from '../../theme';
import { useSettings, useWallet } from '../../wallet/context';
import { Screen } from '../Screen';

export type CameraPermission = 'undetermined' | 'granted' | 'denied';

export interface ScannerScreenProps {
  permission: CameraPermission;
  onRequestPermission: () => void;
  onResult: (outcome: Extract<ScanOutcome, { kind: 'send' }>) => void;
  /** The dapp's proposal arrived; its connect sheet takes over from here. */
  onPaired: () => void;
  onPaste: () => void;
  onBack: () => void;
  /** The live preview; the route supplies the camera so this screen stays testable. */
  renderCamera: (onCode: (data: string) => void) => ReactNode;
}

export function ScannerScreen({
  permission,
  onRequestPermission,
  onResult,
  onPaired,
  onPaste,
  onBack,
  renderCamera,
}: ScannerScreenProps) {
  const wallet = useWallet();
  const { mode } = useSettings();
  const [error, setError] = useState<string | null>(null);
  const handled = useRef(false);

  function onCode(data: string) {
    if (handled.current) return;
    const outcome = interpretScan(data, mode);
    if (outcome.kind === 'error') {
      setError(outcome.message);
      return;
    }
    if (outcome.kind === 'walletconnect') {
      handled.current = true;
      void wallet.walletConnect.pair(outcome.uri).then((paired) => {
        if (paired.ok) {
          onPaired();
          return;
        }
        // Scanning resumes so the user can refresh the dapp's code and try again.
        handled.current = false;
        setError(pairingFailureCopy[paired.code]);
      });
      return;
    }
    handled.current = true;
    onResult(outcome);
  }

  return (
    <Screen title={copy.send.cameraTitle} onBack={onBack}>
      {permission === 'granted' ? (
        <View style={styles.camera}>
          {renderCamera(onCode)}
          <Announce message={error ?? copy.send.cameraHint} />
          <AppText style={styles.hint} {...liveRegion('polite')}>
            {error ?? copy.send.cameraHint}
          </AppText>
        </View>
      ) : permission === 'denied' ? (
        <View style={styles.centered}>
          <EmptyState
            icon="camera"
            title={copy.send.cameraDeniedTitle}
            body={copy.send.cameraDeniedBody}
            actionLabel={copy.send.openSettings}
            onAction={wallet.platform.openSystemSettings}
          />
          <Button variant="secondary" label={copy.send.pasteInstead} onPress={onPaste} />
        </View>
      ) : (
        <View style={styles.centered}>
          <EmptyState
            icon="camera"
            title={copy.send.cameraTitle}
            body={copy.send.cameraHint}
            actionLabel={copy.send.cameraAsk}
            onAction={onRequestPermission}
          />
          <Button variant="secondary" label={copy.send.pasteInstead} onPress={onPaste} />
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  camera: { flex: 1 },
  hint: {
    position: 'absolute',
    bottom: theme.space['8'],
    left: theme.space['screen-gutter'],
    right: theme.space['screen-gutter'],
    textAlign: 'center',
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    padding: theme.space['screen-gutter'],
    gap: theme.space['4'],
  },
});

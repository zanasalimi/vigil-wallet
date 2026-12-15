import { useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { CameraAccess } from '../../camera/useCameraAccess';
import { Announce } from '../../components/Announce';
import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { PermissionState } from '../../components/PermissionState';
import { ProgressLine } from '../../components/ProgressLine';
import { Spinner } from '../../components/Spinner';
import { Toast } from '../../components/Toast';
import { haptic } from '../../components/haptics';
import { useSlowOp } from '../../components/useSlowOp';
import { copy } from '../../copy/copy';
import { scanCopy } from '../../copy/scan';
import { pairingFailureCopy } from '../../walletconnect/copy';
import { interpretScan, type ScanOutcome } from '../../send/scan';
import { theme } from '../../theme';
import { useSettings, useWallet } from '../../wallet/context';

/** Side of the square that frames the code, from the design system's scan guide. */
const frameSide = 240;

export interface ScanProgress {
  done: number;
  total: number;
}

export interface ScannerScreenProps {
  permission: CameraAccess;
  /** False until the system has answered once; the screen stays black rather than flash the wrong state. */
  ready?: boolean;
  /** Hidden when the phone has no torch to turn on. */
  torchAvailable?: boolean;
  /** Set while a code that spans several frames is being read. */
  progress?: ScanProgress | null;
  onRequestPermission: () => void;
  onResult: (outcome: Extract<ScanOutcome, { kind: 'send' }>) => void;
  /** The dapp's proposal arrived; its connect sheet takes over from here. */
  onPaired: () => void;
  onPaste: () => void;
  onBack: () => void;
  /** The live preview; the route supplies the camera so this screen stays testable. */
  renderCamera: (onCode: (data: string) => void, torch: boolean, onReady: () => void) => ReactNode;
}

export function ScannerScreen({
  permission,
  ready = true,
  torchAvailable = true,
  progress = null,
  onRequestPermission,
  onResult,
  onPaired,
  onPaste,
  onBack,
  renderCamera,
}: ScannerScreenProps) {
  const wallet = useWallet();
  const { mode } = useSettings();
  const insets = useSafeAreaInsets();
  const [error, setError] = useState<string | null>(null);
  const [torch, setTorch] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const handled = useRef(false);
  const lastRejected = useRef<string | null>(null);
  const starting = useSlowOp({ running: permission === 'granted' && !cameraReady });

  function reject(data: string, message: string) {
    // A code held in view is read many times a second; one toast per code is enough.
    if (lastRejected.current === data) return;
    lastRejected.current = data;
    setError(message === copy.send.scanNotUsable ? scanCopy.unrecognised : message);
  }

  function onCode(data: string) {
    if (handled.current) return;
    const outcome = interpretScan(data, mode);
    if (outcome.kind === 'error') {
      reject(data, outcome.message);
      return;
    }
    haptic('selection');
    if (outcome.kind === 'walletconnect') {
      handled.current = true;
      void wallet.walletConnect.pair(outcome.uri).then((paired) => {
        if (paired.ok) {
          onPaired();
          return;
        }
        // Scanning resumes so the user can refresh the dapp's code and try again.
        handled.current = false;
        lastRejected.current = null;
        setError(pairingFailureCopy[paired.code]);
      });
      return;
    }
    handled.current = true;
    onResult(outcome);
  }

  const bar = (
    <View style={[styles.bar, { paddingTop: insets.top + theme.space['2'] }]}>
      <View style={styles.barScrim} />
      <AppText variant="headline" accessibilityRole="header" style={styles.title}>
        {scanCopy.title}
      </AppText>
      <View style={styles.barActions}>
        {permission === 'granted' && torchAvailable ? (
          <IconButton
            icon="flashlight"
            label={torch ? scanCopy.torchOff : scanCopy.torchOn}
            onPress={() => {
              setTorch((value) => !value);
            }}
            testID="scan-torch"
          />
        ) : null}
        <IconButton icon="close" label={scanCopy.close} onPress={onBack} testID="scan-close" />
      </View>
    </View>
  );

  if (permission !== 'granted') {
    return (
      <View style={styles.screen}>
        {bar}
        <View style={styles.centered}>
          {ready ? (
            <>
              <PermissionState
                variant={permission === 'denied-blocked' ? 'camera-denied' : 'camera-undetermined'}
                onAction={
                  permission === 'denied-blocked'
                    ? wallet.platform.openSystemSettings
                    : onRequestPermission
                }
                {...(permission === 'denied-blocked' ? { onAlternative: onPaste } : {})}
              />
              {permission === 'denied-blocked' ? null : (
                <Button
                  variant="ghost"
                  label={scanCopy.pasteInstead}
                  onPress={onPaste}
                  testID="scan-paste"
                />
              )}
            </>
          ) : null}
        </View>
      </View>
    );
  }

  const line = progress === null ? scanCopy.hint : scanCopy.reading(progress.done, progress.total);
  return (
    <View style={styles.screen}>
      <View style={StyleSheet.absoluteFill}>
        {renderCamera(onCode, torch, () => {
          setCameraReady(true);
        })}
      </View>
      {cameraReady ? null : (
        <View style={styles.starting} testID="scan-starting">
          {starting === 'idle' || starting === 'quick' ? null : <Spinner />}
          <ProgressLine phase={starting} words={scanCopy.starting} />
        </View>
      )}
      {bar}
      <View style={styles.middle} pointerEvents="box-none">
        <View
          style={styles.frame}
          accessible
          accessibilityLabel={scanCopy.frame}
          testID="scan-frame"
        />
      </View>
      <View style={[styles.foot, { paddingBottom: insets.bottom + theme.space['4'] }]}>
        <AppText variant="callout" style={styles.center} testID="scan-hint">
          {line}
        </AppText>
        <Announce message={line} />
        <Button
          variant="ghost"
          label={scanCopy.pasteInstead}
          onPress={onPaste}
          testID="scan-paste"
        />
      </View>
      <Toast
        visible={error !== null}
        kind="error"
        message={error ?? ''}
        onDismiss={() => {
          setError(null);
          lastRejected.current = null;
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: theme.color.background.canvas },
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['2'],
  },
  barScrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: theme.color.background.canvas,
    opacity: theme.opacity.scrim,
  },
  title: { flex: 1 },
  barActions: { flexDirection: 'row', gap: theme.space['2'] },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame: {
    width: frameSide,
    height: frameSide,
    borderRadius: theme.radius.lg,
    borderWidth: theme.space['0.5'],
    borderColor: theme.color.text.primary,
  },
  starting: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.space['3'],
    backgroundColor: theme.color.background.canvas,
    padding: theme.space['screen-gutter'],
  },
  foot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    gap: theme.space['2'],
    paddingHorizontal: theme.space['screen-gutter'],
  },
  center: { textAlign: 'center' },
  centered: { flex: 1, justifyContent: 'center', padding: theme.space['screen-gutter'] },
});

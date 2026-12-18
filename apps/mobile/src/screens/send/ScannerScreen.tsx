import { useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { CameraAccess } from '../../camera/useCameraAccess';
import { Announce } from '../../components/Announce';
import { MorphText } from '../../components/MorphText';
import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/IconButton';
import { IconPlate } from '../../components/IconPlate';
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
import { useStore } from '../../store/store';
import { sameAddress } from '../../address/address';
import { useSettings, useWallet } from '../../wallet/context';
import { AddressFoundSheet } from './AddressFoundSheet';
import { ScanBrackets, type ScanBracketState } from './ScanBrackets';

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

const unusableMs = 3200;

interface Found {
  outcome: Extract<ScanOutcome, { kind: 'send' }>;
  address: string;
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
  const contacts = useStore(wallet.persona, (value) => value.contacts);
  const [error, setError] = useState<string | null>(null);
  const [unusable, setUnusable] = useState(false);
  const [torch, setTorch] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [copied, setCopied] = useState(false);
  const handled = useRef(false);
  const lastRejected = useRef<string | null>(null);
  const unusableTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const starting = useSlowOp({ running: permission === 'granted' && !cameraReady });

  function reject(data: string, message: string) {
    // A code held in view is read many times a second; one notice per code is enough.
    if (lastRejected.current === data) return;
    lastRejected.current = data;
    haptic('warning');
    if (message === copy.send.scanNotUsable) {
      // The corners turn amber and the hint says so; scanning goes on.
      setUnusable(true);
      if (unusableTimer.current !== null) clearTimeout(unusableTimer.current);
      unusableTimer.current = setTimeout(() => {
        setUnusable(false);
        lastRejected.current = null;
      }, unusableMs);
      return;
    }
    setError(message);
  }

  function onCode(data: string) {
    if (handled.current) return;
    const outcome = interpretScan(data, mode);
    if (outcome.kind === 'error') {
      reject(data, outcome.message);
      return;
    }
    if (outcome.kind === 'walletconnect') {
      haptic('selection');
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
    const address = outcome.prefill.recipient;
    // An address is shown for what it is before anything is sent to it. A code with no address
    // in it has nothing to show, so it carries on as it did.
    if (address === undefined) {
      haptic('selection');
      onResult(outcome);
      return;
    }
    haptic('success');
    setFound({ outcome, address });
  }

  const bracket: ScanBracketState = found !== null ? 'found' : unusable ? 'unusable' : 'looking';
  const contact =
    found === null
      ? undefined
      : contacts.find((entry) => sameAddress(entry.address, found.address));

  const bar = (
    <View style={[styles.bar, { paddingTop: insets.top + theme.space['2'] }]}>
      <IconButton icon="close" label={scanCopy.close} onPress={onBack} testID="scan-close" />
      <AppText variant="sheet-title" accessibilityRole="header" style={styles.title}>
        {scanCopy.title}
      </AppText>
      {permission === 'granted' && torchAvailable ? (
        <IconButton
          icon="flashlight"
          label={torch ? scanCopy.torchOff : scanCopy.torchOn}
          onPress={() => {
            setTorch((value) => !value);
          }}
          testID="scan-torch"
        />
      ) : (
        <View style={styles.barSpacer} />
      )}
    </View>
  );

  if (permission !== 'granted') {
    const blocked = permission === 'denied-blocked';
    const path = Platform.OS === 'ios' ? scanCopy.denied.path.ios : scanCopy.denied.path.android;
    return (
      <View style={styles.screen}>
        {ready ? (
          <View style={[styles.page, { paddingBottom: insets.bottom + theme.space['4'] }]}>
            <View style={styles.pageBody}>
              <IconPlate icon={blocked ? 'cameraOff' : 'camera'} testID="scan-plate" />
              <AppText variant="title-1" accessibilityRole="header" style={styles.center}>
                {blocked ? scanCopy.denied.title : scanCopy.ask.title}
              </AppText>
              <AppText variant="lead" color="secondary" style={styles.center}>
                {blocked ? scanCopy.denied.body(path) : scanCopy.ask.body}
              </AppText>
            </View>
            <View style={styles.pageActions}>
              <Button
                label={blocked ? scanCopy.denied.action : scanCopy.ask.action}
                variant="primary"
                size="lg"
                onPress={blocked ? wallet.platform.openSystemSettings : onRequestPermission}
                testID="scan-permission-action"
                {...(blocked
                  ? {
                      icon: (
                        <Icon
                          name="external"
                          size={theme.size['icon-md']}
                          color={theme.color.text.inverse}
                        />
                      ),
                    }
                  : {})}
              />
              <Button
                variant={blocked ? 'secondary' : 'ghost'}
                size="lg"
                label={scanCopy.pasteInstead}
                onPress={onPaste}
                testID="scan-paste"
              />
            </View>
          </View>
        ) : null}
        {ready ? null : bar}
      </View>
    );
  }

  const line =
    found !== null
      ? scanCopy.foundHint
      : unusable
        ? scanCopy.unrecognised
        : progress === null
          ? scanCopy.hint
          : scanCopy.reading(progress.done, progress.total);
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
        <View accessible accessibilityLabel={scanCopy.frame} testID="scan-frame-label">
          <ScanBrackets state={bracket} />
        </View>
      </View>
      <View style={[styles.foot, { paddingBottom: insets.bottom + theme.space['4'] }]}>
        <MorphText variant="headline" style={styles.center} testID="scan-hint">
          {line}
        </MorphText>
        <AppText variant="subhead" color="secondary" style={styles.center}>
          {scanCopy.hintSub}
        </AppText>
        <Announce message={line} />
        <View style={styles.footActions}>
          <Button
            variant="secondary"
            size="md"
            label={scanCopy.paste}
            onPress={onPaste}
            testID="scan-paste"
            icon={
              <Icon
                name="clipboard"
                size={theme.size['icon-sm']}
                color={theme.color.text.primary}
              />
            }
          />
        </View>
      </View>
      <AddressFoundSheet
        visible={found !== null}
        address={found?.address ?? ''}
        name={contact?.name ?? null}
        copied={copied}
        onCopy={() => {
          if (found === null) return;
          void wallet.platform.copyText(found.address).then(() => {
            setCopied(true);
          });
        }}
        onSend={() => {
          if (found !== null) onResult(found.outcome);
        }}
        onDismiss={() => {
          setFound(null);
          setCopied(false);
          handled.current = false;
          lastRejected.current = null;
        }}
      />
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
  title: { textAlign: 'center' },
  barSpacer: { width: theme.size['touch-min-ios'] },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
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
    gap: theme.space['1'],
    paddingHorizontal: theme.space['screen-gutter'],
  },
  footActions: { alignSelf: 'stretch', marginTop: theme.space['3'] },
  center: { textAlign: 'center' },
  page: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: theme.space['screen-gutter'],
  },
  pageBody: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: theme.space['3'] },
  pageActions: { gap: theme.space['2'] },
});

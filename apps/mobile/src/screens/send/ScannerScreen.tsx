import { useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PhotoRead } from '../../camera/readPhoto';
import type { CameraAccess } from '../../camera/useCameraAccess';
import { Announce } from '../../components/Announce';
import { MorphText } from '../../components/MorphText';
import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { GlassButton, GlassIconButton } from '../../components/Glass';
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
import { useLayout } from '../../layout/useLayout';
import { AddressFoundSheet } from './AddressFoundSheet';
import { PasteCodeScreen, type PasteState } from './PasteCodeScreen';
import {
  ScanBrackets,
  bracketTarget,
  type BracketTarget,
  type CodeBounds,
  type ScanBracketState,
} from './ScanBrackets';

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
  /** A typed name goes to the send flow, which looks it up and checks it. */
  onName: (name: string) => void;
  onBack: () => void;
  /** The live preview; the route supplies the camera so this screen stays testable. */
  /** Reads the code in a photo the user picks; the route supplies the picker and the decoder. */
  onPickPhoto: () => Promise<PhotoRead>;
  renderCamera: (
    onCode: (data: string, bounds?: CodeBounds) => void,
    torch: boolean,
    onReady: () => void,
  ) => ReactNode;
}

const unusableMs = 3200;
// The kit centres the frame at 44 percent of the screen height, a little above the middle.
const frameCentre = 0.44;
const frameCentreCompact = 0.42;
// The kit keeps the camera footer 34 from the bottom edge, whatever the system inset.
const footInset = theme.space['8'] + theme.space['0.5'];
// The kit's centred pages hang the icon 164 from the top edge, not from the middle; a short window
// takes 110 and a 20 gap under the smaller plate.
const pageIconTop = 164;
const pageIconTopCompact = 110;
// A name such as sara.eth has no scheme or prefix; the send flow resolves and checks it.
const looksLikeName = (text: string) => /^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+)+$/u.test(text);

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
  onName,
  onBack,
  onPickPhoto,
  renderCamera,
}: ScannerScreenProps) {
  const wallet = useWallet();
  const { mode } = useSettings();
  const insets = useSafeAreaInsets();
  const { top, height, compactHeight } = useLayout();
  const contacts = useStore(wallet.persona, (value) => value.contacts);
  const [error, setError] = useState<string | null>(null);
  const [unusable, setUnusable] = useState(false);
  const [torch, setTorch] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [copied, setCopied] = useState(false);
  const [reading, setReading] = useState(false);
  const [target, setTarget] = useState<BracketTarget | null>(null);
  const frame = useRef<CodeBounds | null>(null);
  const [pasting, setPasting] = useState(false);
  const [pasted, setPasted] = useState('');
  const [pasteProblem, setPasteProblem] = useState<string | null>(null);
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

  function onCode(data: string, bounds?: CodeBounds) {
    if (handled.current) return;
    const outcome = interpretScan(data, mode);
    if (outcome.kind === 'error') {
      reject(data, outcome.message);
      return;
    }
    if (outcome.kind === 'walletconnect') {
      pair(outcome.uri, setError);
      return;
    }
    if (bounds !== undefined && frame.current !== null) {
      setTarget(bracketTarget(bounds, frame.current));
    }
    accept(outcome);
  }

  function pair(uri: string, fail: (message: string) => void) {
    haptic('selection');
    handled.current = true;
    void wallet.walletConnect.pair(uri).then((paired) => {
      if (paired.ok) {
        onPaired();
        return;
      }
      // Scanning resumes so the user can refresh the dapp's code and try again.
      handled.current = false;
      lastRejected.current = null;
      fail(pairingFailureCopy[paired.code]);
    });
  }

  function accept(outcome: Extract<ScanOutcome, { kind: 'send' }>) {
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

  const pasteOutcome = pasted.trim() === '' ? null : interpretScan(pasted.trim(), mode);
  const pasteState: PasteState =
    pasteOutcome === null
      ? 'idle'
      : pasteOutcome.kind !== 'error' || looksLikeName(pasted.trim())
        ? 'ready'
        : 'invalid';

  function continuePaste() {
    const text = pasted.trim();
    if (pasteOutcome === null || handled.current) return;
    if (pasteOutcome.kind === 'walletconnect') {
      pair(pasteOutcome.uri, setPasteProblem);
    } else if (pasteOutcome.kind === 'send') {
      accept(pasteOutcome);
    } else if (looksLikeName(text)) {
      onName(text);
    }
  }

  function pasteFromClipboard() {
    void wallet.platform.readText().then((text) => {
      wallet.clipboard.notePaste(text);
      setPasteProblem(null);
      setPasted(text);
    });
  }

  function pickPhoto() {
    if (reading || handled.current) return;
    setReading(true);
    const finish = (read: PhotoRead) => {
      setReading(false);
      if (read.kind === 'code') onCode(read.data);
      else if (read.kind === 'none') setError(scanCopy.noCodeInPhoto);
    };
    onPickPhoto().then(finish, () => {
      finish({ kind: 'none' });
    });
  }

  function openPaste() {
    setPasteProblem(null);
    setPasting(true);
  }

  const bracket: ScanBracketState = found !== null ? 'found' : unusable ? 'unusable' : 'looking';
  const contact =
    found === null
      ? undefined
      : contacts.find((entry) => sameAddress(entry.address, found.address));

  const foundSheet = (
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
        setTarget(null);
        setCopied(false);
        handled.current = false;
        lastRejected.current = null;
      }}
    />
  );

  const bar = (
    <View style={[styles.bar, { paddingTop: top + theme.space['1.5'] }]}>
      <GlassIconButton icon="close" label={scanCopy.close} onPress={onBack} testID="scan-close" />
      <AppText variant="sheet-title" accessibilityRole="header" style={styles.title}>
        {scanCopy.title}
      </AppText>
      {permission === 'granted' && torchAvailable ? (
        <GlassIconButton
          icon="flashlight"
          selected={torch}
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

  const closeOnly = (
    <View style={[styles.bar, { paddingTop: top + theme.space['1.5'] }]}>
      <GlassIconButton icon="close" label={scanCopy.close} onPress={onBack} testID="scan-close" />
    </View>
  );

  if (pasting) {
    // The generic line covers text that is no code at all; a code with a specific problem says so.
    const specific =
      pasteState === 'invalid' &&
      pasteOutcome?.kind === 'error' &&
      pasteOutcome.message !== copy.send.scanNotUsable
        ? pasteOutcome.message
        : undefined;
    const message = pasteProblem ?? specific;
    return (
      <View style={styles.screen}>
        <PasteCodeScreen
          value={pasted}
          state={pasteProblem === null ? pasteState : 'invalid'}
          {...(message === undefined ? {} : { message })}
          onChangeText={(text) => {
            setPasteProblem(null);
            setPasted(text);
          }}
          onPaste={pasteFromClipboard}
          onContinue={continuePaste}
          onBack={() => {
            setPasting(false);
          }}
        />
        {foundSheet}
      </View>
    );
  }

  if (permission !== 'granted') {
    const blocked = permission === 'denied-blocked';
    const path = Platform.OS === 'ios' ? scanCopy.denied.path.ios : scanCopy.denied.path.android;
    return (
      <View style={styles.screen}>
        {ready ? (
          <View
            style={[
              styles.page,
              {
                paddingTop: compactHeight ? pageIconTopCompact : pageIconTop,
                paddingBottom: insets.bottom + theme.space['4'],
              },
            ]}
            testID="scan-page"
          >
            <View style={styles.pageBody}>
              <IconPlate
                icon="camera"
                crossed={blocked}
                compact={compactHeight}
                testID="scan-plate"
              />
              <AppText
                variant="title-1"
                accessibilityRole="header"
                style={[
                  styles.center,
                  styles.pageTitle,
                  compactHeight ? styles.pageTitleCompact : null,
                ]}
                testID="scan-page-title"
              >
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
                onPress={openPaste}
                testID="scan-paste"
              />
            </View>
          </View>
        ) : null}
        {/* The kit's explanation pages carry no bar, but a page with only two ways forward would
            trap the user who wants out; the back control stays in the corner. */}
        {ready ? closeOnly : bar}
      </View>
    );
  }

  const line = reading
    ? scanCopy.readingPhoto
    : found !== null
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
          <ProgressLine phase={starting} words={scanCopy.starting} align="center" />
        </View>
      )}
      {bar}
      <View
        style={[
          styles.middle,
          { paddingBottom: height * (1 - 2 * (compactHeight ? frameCentreCompact : frameCentre)) },
        ]}
        pointerEvents="box-none"
        testID="scan-middle"
      >
        <View
          accessible
          accessibilityLabel={scanCopy.frame}
          testID="scan-frame-label"
          onLayout={(event) => {
            frame.current = event.nativeEvent.layout;
          }}
        >
          <ScanBrackets state={bracket} target={target} />
        </View>
      </View>
      <View
        style={[styles.foot, { paddingBottom: Math.max(insets.bottom, footInset) }]}
        testID="scan-foot"
      >
        <MorphText variant="headline" style={styles.center} testID="scan-hint">
          {line}
        </MorphText>
        <AppText variant="subhead" color="secondary" style={styles.center}>
          {scanCopy.hintSub}
        </AppText>
        <Announce message={line} />
        <View style={styles.footActions}>
          <GlassButton
            icon="clipboard"
            label={scanCopy.paste}
            fill
            onPress={openPaste}
            testID="scan-paste"
          />
          <GlassButton
            icon="image"
            label={scanCopy.photos}
            fill
            onPress={pickPhoto}
            testID="scan-photos"
          />
        </View>
      </View>
      {foundSheet}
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
  footActions: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    gap: theme.space['2.5'],
    marginTop: theme.space['3.5'],
  },
  center: { textAlign: 'center' },
  page: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: theme.space['6'],
  },
  pageBody: { flex: 1, alignItems: 'center' },
  // The kit sets this title tighter than the token, 28 under the plate and 36 above the body.
  pageTitle: {
    lineHeight: theme.typography['title-1'].fontSize * 1.3,
    marginTop: theme.space['6'] + theme.space['1'],
    marginBottom: theme.space['8'] + theme.space['1'],
  },
  pageTitleCompact: { marginTop: theme.space['5'] },
  pageActions: { gap: theme.space['2'] },
});

import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { GuardianMark } from '../../components/GuardianMark';
import { HoldButton } from '../../components/HoldButton';
import { IconButton } from '../../components/IconButton';
import { Icon } from '../../components/Icon';
import { PermissionState } from '../../components/PermissionState';
import { ProgressLine } from '../../components/ProgressLine';
import { QrCode } from '../../components/QrCode';
import { Skeleton } from '../../components/Skeleton';
import type { SlowOpPhase } from '../../components/slowOp';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { FrameTextField } from '../../pairing/FrameTextField';
import type { CameraPermission } from '../../pairing/camera';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { clock } from '../clock';
import type { PairingKind, PairingState } from '../service';

const text = vaultFlowCopy.pair;

export interface PairingViewProps {
  kind: PairingKind;
  /** Guardian side: read the code with the camera, or only take it typed or pasted. */
  entry?: 'scan' | 'code';
  /** Null while the invite is being prepared. */
  state: PairingState | null;
  /** The other person's name once known; before that the screens say "the other phone". */
  peerName?: string;
  permission: CameraPermission;
  onRequestPermission: () => void;
  onOpenSettings: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  /** The wait ladder for the step that is waiting on the other phone. */
  phase: SlowOpPhase;
  onFeed: (text: string) => void;
  onAccept: () => void;
  onDecline: () => void;
  onMatches: () => void;
  onConfirm: () => void;
  onMismatch: () => void;
  /** Discards the pairing and closes. */
  onLeave: () => void;
  onRestart: () => void;
  onKeepWaiting: () => void;
  onDone: () => void;
}

const stepNumber = (state: PairingState): number => {
  switch (state.step) {
    case 'invite':
      return 2;
    case 'scan':
      return 1;
    case 'invitation':
      return 2;
    case 'compare':
      return 3;
    case 'confirm':
      return 4;
    case 'done':
    case 'stopped':
      return 5;
  }
};

/** Pairing screens for both phones. One step at a time, one instruction on each. */
export function PairingView(props: PairingViewProps) {
  const { kind, state } = props;
  const [leaving, setLeaving] = useState(false);
  const finished = state !== null && (state.step === 'done' || state.step === 'stopped');

  // Back never walks out of a half-finished pairing; it asks first.
  useEffect(() => {
    if (finished) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setLeaving(true);
      return true;
    });
    return () => {
      sub.remove();
    };
  }, [finished]);

  const title =
    kind === 'owner'
      ? text.ownerTitle
      : kind === 'replace'
        ? text.replaceTitle
        : text.guardianTitle;
  const close = () => {
    if (finished) props.onLeave();
    else setLeaving(true);
  };

  return (
    <Screen
      title={title}
      trailing={
        <IconButton
          icon="close"
          label={vaultFlowCopy.leave.close}
          onPress={close}
          testID="pair-close"
        />
      }
    >
      <ScrollView contentContainerStyle={styles.content} testID="pair-body">
        {state !== null && !finished ? (
          <AppText variant="footnote" color="secondary" testID="pair-progress">
            {vaultFlowCopy.step(stepNumber(state), 5)}
          </AppText>
        ) : null}
        <Body {...props} />
      </ScrollView>
      <Dialog
        visible={leaving}
        title={vaultFlowCopy.leave.title}
        body={vaultFlowCopy.leave.body}
        variant="destructive"
        confirm={{
          label: vaultFlowCopy.leave.confirm,
          onPress: () => {
            setLeaving(false);
            props.onLeave();
          },
        }}
        cancel={{
          label: vaultFlowCopy.leave.stay,
          onPress: () => {
            setLeaving(false);
          },
        }}
      />
    </Screen>
  );
}

function Body(props: PairingViewProps) {
  const { state, kind } = props;
  const other = props.peerName ?? 'the other phone';
  if (state === null) {
    return (
      <View testID="pair-loading" style={styles.block}>
        <AppText variant="title-2" accessibilityRole="header">
          {text.preparing}
        </AppText>
        <Skeleton text="headline" ratio={0.6} />
        <Skeleton text="callout" ratio={0.9} />
      </View>
    );
  }
  switch (state.step) {
    case 'invite':
      return (
        <View style={styles.block} testID="pair-invite">
          <AppText variant="title-2" accessibilityRole="header">
            {text.codeTitle}
          </AppText>
          <AppText color="secondary">{text.codeBody(state.frames)}</AppText>
          <View style={styles.center}>
            <QrCode value={state.qr} label={text.codeLabel(state.frame + 1, state.frames)} />
          </View>
          <AppText variant="callout" style={styles.centerText} testID="pair-part">
            {text.part(state.frame + 1, state.frames)}
          </AppText>
          <AppText
            variant="footnote"
            color="secondary"
            style={styles.centerText}
            testID="pair-expiry"
          >
            {text.expires(clock(state.secondsLeft))}
          </AppText>
          <ProgressLine
            phase={props.phase}
            words={kind === 'owner' ? text.waitingFor(other) : text.waiting}
            stuckWords={text.stillWaiting}
            actions={[
              { label: text.keepWaiting, onPress: props.onKeepWaiting },
              { label: text.startAgain, onPress: props.onRestart },
            ]}
          />
        </View>
      );
    case 'scan':
      return <Scan {...props} progress={`${String(state.frame)}/${String(state.frames)}`} />;
    case 'invitation':
      return (
        <View style={styles.block} testID="pair-invitation">
          <View style={styles.center}>
            <GuardianMark size="md" mood="idle" decorative />
          </View>
          <AppText variant="title-2" accessibilityRole="header" style={styles.centerText}>
            {text.invitationTitle(state.ownerName)}
          </AppText>
          <AppText color="secondary">{text.invitationBody}</AppText>
          <AppText variant="subhead" color="secondary" accessibilityRole="header">
            {text.canTitle}
          </AppText>
          {text.can.map((line) => (
            <View key={line} style={styles.canRow}>
              <Icon name="check" size={theme.size['icon-sm']} color={theme.color.text.secondary} />
              <AppText style={styles.fill}>{line}</AppText>
            </View>
          ))}
          <View style={styles.buttons}>
            <Button
              label={text.decline}
              variant="secondary"
              width="fill"
              onPress={props.onDecline}
            />
            <Button label={text.continue} width="fill" onPress={props.onAccept} />
          </View>
        </View>
      );
    case 'compare': {
      const spaced = `${state.code.slice(0, 3)} ${state.code.slice(3)}`;
      return (
        <View style={styles.block} testID="pair-compare">
          <AppText variant="title-2" accessibilityRole="header">
            {text.compareTitle}
          </AppText>
          <AppText color="secondary">{text.compareBody(state.peerName)}</AppText>
          <AppText
            variant="display"
            accessibilityLabel={text.compareQuestion(state.code.split('').join(' '))}
            style={[styles.code, styles.centerText]}
            testID="pair-code"
          >
            {spaced}
          </AppText>
          <View style={styles.centerRow} testID="pair-live">
            <Icon
              name={state.peer ? 'checkCircle' : 'timer'}
              size={theme.size['icon-sm']}
              color={state.peer ? theme.color.status.safe : theme.color.text.secondary}
            />
            <AppText variant="callout" color="secondary" accessibilityLiveRegion="polite">
              {state.peer ? text.peerMatches(state.peerName) : text.checking(state.peerName)}
            </AppText>
          </View>
          <View style={styles.buttons}>
            <Button
              label={text.differ}
              hint={text.differHint}
              variant="secondary"
              width="fill"
              state={state.own ? 'disabled' : 'default'}
              onPress={props.onMismatch}
              testID="pair-differ"
            />
            <Button
              label={state.own ? text.waitingForPeer(state.peerName) : text.matches}
              width="fill"
              state={state.own ? 'loading' : 'default'}
              onPress={props.onMatches}
              testID="pair-matches"
            />
          </View>
        </View>
      );
    }
    case 'confirm':
      return (
        <View style={styles.block} testID="pair-confirm">
          <AppText variant="title-2" accessibilityRole="header">
            {text.confirmTitle}
          </AppText>
          <AppText color="secondary">{text.confirmBody}</AppText>
          <HoldButton verb={text.holdVerb} onConfirm={props.onConfirm} state="default" />
          <ProgressLine phase={props.phase} words={vaultFlowCopy.pair.joiningWith(other)} />
        </View>
      );
    case 'done':
      return (
        <View style={styles.block} testID="pair-done">
          <View style={styles.center}>
            <GuardianMark size="lg" mood="ok" decorative />
          </View>
          <AppText variant="title-1" accessibilityRole="header" style={styles.centerText}>
            {kind === 'guardian'
              ? text.doneGuardian(state.peerName)
              : text.doneOwner(state.peerName)}
          </AppText>
          <AppText color="secondary" style={styles.centerText}>
            {kind === 'guardian' ? text.doneGuardianBody : text.doneOwnerBody(state.peerName)}
          </AppText>
          <Button
            label={kind === 'guardian' ? text.backToVault : text.done}
            width="full"
            onPress={props.onDone}
          />
        </View>
      );
    case 'stopped':
      return <Stopped {...props} reason={state.reason} other={other} />;
  }
}

function Scan(props: PairingViewProps & { progress: string }) {
  const { permission } = props;
  const state = props.state;
  const progress =
    state !== null && state.step === 'scan' && state.frame > 0
      ? text.scanProgress(state.frame, state.frames)
      : text.scanHint;
  if (props.entry === 'code' || permission === 'denied' || permission === 'undetermined') {
    return (
      <View style={styles.block} testID="pair-scan">
        {props.entry === 'code' ? (
          <AppText variant="title-2" accessibilityRole="header">
            {text.codeEntryTitle}
          </AppText>
        ) : (
          <PermissionState
            variant={permission === 'denied' ? 'camera-denied' : 'camera-undetermined'}
            onAction={permission === 'denied' ? props.onOpenSettings : props.onRequestPermission}
          />
        )}
        <FrameTextField
          testID="pair-paste"
          readText={props.readText}
          onParts={(parts) => {
            parts.forEach(props.onFeed);
          }}
        />
      </View>
    );
  }
  return (
    <View style={styles.block} testID="pair-scan">
      <AppText variant="title-2" accessibilityRole="header">
        {text.scanTitle}
      </AppText>
      <View style={styles.camera}>{props.renderCamera(props.onFeed)}</View>
      <AppText color="secondary" accessibilityLiveRegion="polite" testID="pair-scan-hint">
        {progress}
      </AppText>
      <AppText variant="footnote" color="secondary">
        {text.scanSub}
      </AppText>
      <FrameTextField
        testID="pair-paste"
        readText={props.readText}
        onParts={(parts) => {
          parts.forEach(props.onFeed);
        }}
      />
      <ProgressLine
        phase={props.phase}
        words={text.scanHint}
        stuckWords={text.stillWaiting}
        actions={[{ label: text.startAgain, onPress: props.onRestart }]}
      />
    </View>
  );
}

function Stopped(props: PairingViewProps & { reason: string; other: string }) {
  const { reason, other } = props;
  const known: Record<string, { title: string; body: string }> = {
    mismatch: { title: text.stopTitle, body: text.stopMismatch(other) },
    declined: { title: text.declinedTitle, body: text.stopDeclined },
    lost: { title: text.lostTitle, body: text.stopLost },
  };
  const found = known[reason];
  const failure = found ?? {
    title: text.stopTitle,
    body: vaultFlowCopy.failure(reason as Parameters<typeof vaultFlowCopy.failure>[0]),
  };
  const offline = reason === 'offline';
  return (
    <View testID="pair-stopped" style={styles.block}>
      <EmptyState
        mood={reason === 'mismatch' ? 'alarm' : 'warn'}
        title={offline ? text.offlineTitle : failure.title}
        body={failure.body}
        actionLabel={text.startAgain}
        onAction={props.onRestart}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'], paddingBottom: theme.space['8'] },
  block: { gap: theme.space['4'] },
  center: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
  centerRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    justifyContent: 'center',
  },
  fill: { flex: 1 },
  canRow: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  buttons: { flexDirection: 'row', gap: theme.space['3'] },
  code: { fontVariant: ['tabular-nums'], letterSpacing: 4, marginVertical: theme.space['6'] },
  camera: {
    borderRadius: theme.radius.md,
    height: theme.size['qr-code'],
    overflow: 'hidden',
  },
});

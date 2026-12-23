import { useEffect, useState, type ReactNode } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { FrameDots } from '../../components/FrameDots';
import { GuardianMark } from '../../components/GuardianMark';
import { HoldButton } from '../../components/HoldButton';
import { IconButton } from '../../components/IconButton';
import { PermissionState } from '../../components/PermissionState';
import { ProgressLine } from '../../components/ProgressLine';
import { Skeleton } from '../../components/Skeleton';
import type { SlowOpPhase } from '../../components/slowOp';
import { scanCopy } from '../../copy/scan';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { FrameQr } from '../../pairing/FrameQr';
import { FrameTextField } from '../../pairing/FrameTextField';
import type { CameraPermission } from '../../pairing/camera';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { clock } from '../clock';
import { useNowSeconds } from '../useNowSeconds';
import type { PairingFrame, PairingKind, PairingState, ScannedFrame, ShownFrame } from '../service';
import type { FailReason } from '../types';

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
  /** The phone itself has a connection, so a read that failed was turned away, not cut off. */
  connected?: boolean;
  /** The last thing scanned or pasted was not a part of a pairing code. */
  unreadable?: boolean;
  nowMs: () => number;
  /** Hands the text of a frame to the system share sheet. Frames are public by design. */
  onShare: (text: string) => void;
  onFeed: (text: string) => void;
  /** The other phone has read the frame on screen. */
  onNext: () => void;
  onConfirm: () => void;
  /** Discards the pairing and closes. */
  onLeave: () => void;
  onRestart: () => void;
  onKeepWaiting: () => void;
  onDone: () => void;
}

const frameStep: Record<PairingFrame, number> = {
  invite: 1,
  reply: 2,
  reveal: 2,
  plan: 4,
  release: 4,
  answer: 4,
};

const stepNumber = (state: PairingState): number => {
  switch (state.step) {
    case 'preparing':
      return 1;
    case 'show':
    case 'scan':
      return frameStep[state.frame];
    case 'compare':
      return 3;
    case 'replacing':
      return 4;
    case 'confirm':
      return 4;
    case 'done':
    case 'stopped':
      return 5;
  }
};

// A code past its time can no longer be answered, so the screen showing or scanning it gives way.
const settled = (state: PairingState | null, now: number): PairingState | null =>
  (state?.step === 'show' || state?.step === 'scan') &&
  state.expiresAt !== undefined &&
  state.expiresAt <= now
    ? { step: 'stopped', reason: 'expired' }
    : state;

/** Pairing screens for both phones. One step at a time, one instruction on each. */
export function PairingView(props: PairingViewProps) {
  const { kind } = props;
  const now = useNowSeconds(props.nowMs, 1000);
  const state = settled(props.state, now);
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
      padded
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
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        testID="pair-body"
      >
        {state !== null && !finished ? (
          <AppText variant="footnote" color="secondary" testID="pair-progress">
            {vaultFlowCopy.step(stepNumber(state), 5)}
          </AppText>
        ) : null}
        <Body {...props} state={state} now={now} />
      </ScrollView>
      <Dialog
        visible={leaving}
        title={vaultFlowCopy.leave.title}
        body={
          state !== null && stepNumber(state) >= 4
            ? vaultFlowCopy.leave.pairedBody
            : vaultFlowCopy.leave.body
        }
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

function Body(props: PairingViewProps & { now: number }) {
  const { state, kind } = props;
  const other = props.peerName ?? 'the other phone';
  if (state === null || state.step === 'preparing') {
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
    case 'show':
      return (
        <Show {...props} frame={state.frame} parts={state.parts} expiresAt={state.expiresAt} />
      );
    case 'scan':
      return (
        <Scan
          {...props}
          frame={state.frame}
          have={state.have}
          frames={state.frames}
          {...(state.problem === undefined ? {} : { problem: state.problem })}
        />
      );
    case 'replacing':
      return (
        <View style={styles.block} testID="pair-replacing">
          <AppText variant="title-2" accessibilityRole="header">
            {text.replacingTitle}
          </AppText>
          <ProgressLine
            phase={props.phase}
            words={text.replacing}
            stuckWords={text.replacingStuck}
            actions={[{ label: text.keepWaiting, onPress: props.onKeepWaiting }]}
          />
        </View>
      );
    case 'compare':
      return (
        <View style={styles.block} testID="pair-compare">
          <View style={styles.center}>
            <GuardianMark size="md" mood="idle" decorative />
          </View>
          <AppText variant="title-2" accessibilityRole="header">
            {text.compareTitle}
          </AppText>
          <AppText color="secondary">{text.compareBody}</AppText>
          <ProgressLine phase={props.phase} words={text.comparing} />
        </View>
      );
    case 'confirm':
      return (
        <View style={styles.block} testID="pair-confirm">
          <AppText variant="title-2" accessibilityRole="header">
            {text.confirmTitle}
          </AppText>
          <AppText color="secondary">{text.confirmBody}</AppText>
          <HoldButton
            verb={text.holdVerb}
            onConfirm={props.onConfirm}
            state={state.busy ? 'loading' : 'default'}
          />
          {state.busy ? (
            <ProgressLine phase={props.phase} words={vaultFlowCopy.pair.joiningWith(other)} />
          ) : null}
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
              : kind === 'replace'
                ? text.replaceDoneTitle
                : text.doneOwner(state.peerName)}
          </AppText>
          <AppText color="secondary" style={styles.centerText}>
            {kind === 'guardian'
              ? text.doneGuardianBody
              : kind === 'replace'
                ? text.replaceDoneBody(state.peerName)
                : text.doneOwnerBody(state.peerName)}
          </AppText>
          <Button
            label={
              kind === 'guardian'
                ? text.backToVault
                : kind === 'replace'
                  ? text.showVaultCode
                  : text.done
            }
            width="full"
            onPress={props.onDone}
          />
        </View>
      );
    case 'stopped':
      return kind === 'replace' ? (
        <ReplaceStopped {...props} reason={state.reason} />
      ) : (
        <Stopped {...props} reason={state.reason} other={other} />
      );
  }
}

const showCopy = (frame: ShownFrame, parts: number) => {
  switch (frame) {
    case 'invite':
      return { title: text.codeTitle, body: text.codeBody(parts), next: text.scannedIt };
    case 'reply':
      return { title: text.replyTitle, body: text.replyBody(parts), next: text.shownIt };
    case 'reveal':
      return { title: text.revealTitle, body: text.revealBody, next: text.shownIt };
    case 'plan':
      return { title: text.planTitle, body: text.planBody, next: text.shownIt };
    case 'release':
      return { title: text.releaseTitle, body: text.releaseBody(parts), next: text.approved };
  }
};

function Show(
  props: PairingViewProps & {
    frame: ShownFrame;
    parts: readonly string[];
    expiresAt: number;
    now: number;
  },
) {
  const words = showCopy(props.frame, props.parts.length);
  const other = props.peerName ?? 'the other phone';
  return (
    <View style={styles.block} testID={`pair-show-${props.frame}`}>
      <AppText variant="title-2" accessibilityRole="header">
        {words.title}
      </AppText>
      <AppText color="secondary">{words.body}</AppText>
      <View style={styles.center}>
        <FrameQr parts={props.parts} onShare={props.onShare} testID="pair-qr" />
      </View>
      <AppText variant="footnote" color="secondary" style={styles.centerText} testID="pair-expiry">
        {text.expires(clock(props.expiresAt - props.now))}
      </AppText>
      <Button label={words.next} width="full" onPress={props.onNext} testID="pair-next" />
      {props.frame === 'invite' ? (
        <ProgressLine
          phase={props.phase}
          words={props.kind === 'owner' ? text.waitingFor(other) : text.waiting}
          stuckWords={text.stillWaiting}
          actions={[
            { label: text.keepWaiting, onPress: props.onKeepWaiting },
            { label: text.startAgain, onPress: props.onRestart },
          ]}
        />
      ) : null}
    </View>
  );
}

const scanTitle = (frame: ScannedFrame): string => {
  switch (frame) {
    case 'invite':
      return text.scanTitle;
    case 'reply':
      return text.scanReplyTitle;
    case 'reveal':
      return text.scanRevealTitle;
    case 'plan':
      return text.scanPlanTitle;
    case 'answer':
      return text.scanApprovalTitle;
  }
};

const entryTitle: Record<ScannedFrame, string> = {
  invite: text.codeEntryTitle,
  reply: text.replyEntryTitle,
  reveal: text.revealEntryTitle,
  plan: text.planEntryTitle,
  answer: text.approvalEntryTitle,
};

function Scan(
  props: PairingViewProps & {
    frame: ScannedFrame;
    have: number;
    frames: number;
    problem?: FailReason;
  },
) {
  const { permission } = props;
  const answering = props.frame === 'answer';
  const problem = props.unreadable
    ? scanCopy.unrecognised
    : props.problem === undefined
      ? null
      : vaultFlowCopy.failure(props.problem);
  const notice =
    problem === null ? null : (
      <AppText variant="callout" accessibilityRole="alert">
        {problem}
      </AppText>
    );
  // Only the first frame each phone reads comes from someone who still has to find the screen.
  const otherPath =
    props.kind !== 'guardian' && props.frame === 'reply'
      ? text.guardianPath
      : props.kind === 'guardian' && props.frame === 'invite'
        ? text.ownerPath
        : null;
  const progress = props.have > 0 ? text.scanProgress(props.have, props.frames) : text.scanHint;
  const paste = (
    <FrameTextField
      testID="pair-paste"
      readText={props.readText}
      onParts={(parts) => {
        parts.forEach(props.onFeed);
      }}
    />
  );
  if (props.entry === 'code' || permission === 'denied' || permission === 'undetermined') {
    return (
      <View style={styles.block} testID="pair-scan">
        {props.entry === 'code' ? (
          <AppText variant="title-2" accessibilityRole="header">
            {entryTitle[props.frame]}
          </AppText>
        ) : (
          <PermissionState
            variant={permission === 'denied' ? 'camera-denied' : 'camera-undetermined'}
            onAction={permission === 'denied' ? props.onOpenSettings : props.onRequestPermission}
          />
        )}
        {notice}
        {paste}
      </View>
    );
  }
  return (
    <View style={styles.block} testID="pair-scan">
      <AppText variant="title-2" accessibilityRole="header">
        {scanTitle(props.frame)}
      </AppText>
      {notice}
      <View style={styles.camera}>{props.renderCamera(props.onFeed)}</View>
      {props.frames > 0 ? (
        <FrameDots
          total={props.frames}
          mode="collected"
          value={props.have}
          label={text.scanProgress(props.have, props.frames)}
          testID="pair-scan-dots"
        />
      ) : null}
      <AppText color="secondary" accessibilityLiveRegion="polite" testID="pair-scan-hint">
        {progress}
      </AppText>
      {otherPath === null ? null : (
        <AppText variant="footnote" color="secondary">
          {otherPath}
        </AppText>
      )}
      {paste}
      {answering ? (
        <ProgressLine
          phase={props.phase}
          words={text.replacing}
          stuckWords={text.replacingStuck}
          actions={[{ label: text.keepWaiting, onPress: props.onKeepWaiting }]}
        />
      ) : (
        <ProgressLine
          phase={props.phase}
          words={text.scanHint}
          stuckWords={text.stillWaiting}
          actions={[{ label: text.startAgain, onPress: props.onRestart }]}
        />
      )}
    </View>
  );
}

function ReplaceStopped(props: PairingViewProps & { reason: string }) {
  const expired = props.reason === 'expired';
  const busy = props.reason === 'offline' && props.connected === true;
  return (
    <View testID="pair-stopped" style={styles.block}>
      <EmptyState
        mood="warn"
        title={expired ? text.expiredTitle : text.replaceStopTitle}
        body={
          expired
            ? text.expired
            : busy
              ? text.busy
              : vaultFlowCopy.failure(props.reason as Parameters<typeof vaultFlowCopy.failure>[0])
        }
        actionLabel={text.tryAgain}
        onAction={props.onRestart}
      />
    </View>
  );
}

function Stopped(props: PairingViewProps & { reason: string; other: string }) {
  const { reason, other } = props;
  const known: Record<string, { title: string; body: string }> = {
    mismatch: { title: text.stopTitle, body: text.stopMismatch(other) },
    lost: { title: text.lostTitle, body: text.stopLost },
    // The guardian never made an invite, so "that invite expired" would be addressed to the owner.
    ...(props.kind === 'guardian'
      ? { expired: { title: text.guardianLateTitle, body: text.guardianLate } }
      : {}),
  };
  const found = known[reason];
  const failure = found ?? {
    title: text.stopTitle,
    body: vaultFlowCopy.failure(reason as Parameters<typeof vaultFlowCopy.failure>[0]),
  };
  const offline = reason === 'offline';
  const busy = offline && props.connected === true;
  return (
    <View testID="pair-stopped" style={styles.block}>
      <EmptyState
        mood={reason === 'mismatch' ? 'alarm' : 'warn'}
        title={busy ? text.busyTitle : offline ? text.offlineTitle : failure.title}
        body={busy ? text.busy : failure.body}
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

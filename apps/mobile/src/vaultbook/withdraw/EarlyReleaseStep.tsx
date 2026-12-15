import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ProgressLine } from '../../components/ProgressLine';
import { useSlowOp } from '../../components/useSlowOp';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import type { CameraPermission } from '../../pairing/camera';
import { FrameQr } from '../../pairing/FrameQr';
import { theme } from '../../theme';
import { ScanStage } from '../actions/ScanStage';
import { clock } from '../clock';
import { useVaultsService } from '../context';
import type { FailReason } from '../types';
import { useNowSeconds } from '../useNowSeconds';

const text = vaultFlowCopy.withdraw;

type Step =
  | { kind: 'preparing' }
  | { kind: 'show'; parts: readonly string[]; expiresAt: number }
  | { kind: 'scan'; parts: readonly string[]; expiresAt: number; problem?: FailReason }
  | { kind: 'sending' }
  | { kind: 'failed'; reason: FailReason };

export interface EarlyReleaseStepProps {
  vaultId: string;
  value: bigint;
  to: string;
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  onShare: (text: string) => void;
  nowMs: () => number;
  onReleased: () => void;
}

/**
 * The owner's side of releasing now: sign the request, show it to the guardian, then take their
 * answer by camera or pasted text. Nothing is sent until the answer matches this exact request.
 */
export function EarlyReleaseStep(props: EarlyReleaseStepProps) {
  const service = useVaultsService();
  const [step, setStep] = useState<Step>({ kind: 'preparing' });
  const [attempt, setAttempt] = useState(0);
  const started = useRef(-1);
  const now = useNowSeconds(props.nowMs);
  const phase = useSlowOp({
    running: step.kind === 'preparing' || step.kind === 'sending',
    attempt,
  });
  const { vaultId, value, to } = props;

  useEffect(() => {
    // Signing asks for the owner's fingerprint, so a re-render must never sign a second request.
    if (started.current === attempt) return;
    started.current = attempt;
    setStep({ kind: 'preparing' });
    void service.startEarlyRelease(vaultId, value, to).then((result) => {
      setStep(
        result.ok
          ? { kind: 'show', parts: result.value.parts, expiresAt: result.value.expiresAt }
          : { kind: 'failed', reason: result.reason },
      );
    });
  }, [service, vaultId, value, to, attempt]);

  if (step.kind === 'preparing' || step.kind === 'sending') {
    return (
      <ProgressLine
        phase={phase === 'idle' ? 'explain' : phase}
        words={step.kind === 'preparing' ? text.preparingRequest : text.answerChecking}
      />
    );
  }
  if (step.kind === 'failed') {
    return (
      <View style={styles.block} testID="early-failed">
        <Banner variant="warning" title={text.error} message={vaultFlowCopy.failure(step.reason)} />
        <Button
          label={text.retry}
          variant="secondary"
          width="full"
          onPress={() => {
            setAttempt((value) => value + 1);
          }}
        />
      </View>
    );
  }
  if (step.kind === 'show') {
    return (
      <View style={styles.block} testID="early-show">
        <AppText variant="headline">{text.requestTitle}</AppText>
        <AppText color="secondary">{text.requestBody}</AppText>
        <FrameQr parts={step.parts} onShare={props.onShare} testID="early-qr" />
        <AppText variant="footnote" color="secondary" style={styles.center}>
          {text.requestExpires(clock(step.expiresAt - now))}
        </AppText>
        <Button
          label={text.requestNext}
          width="full"
          onPress={() => {
            setStep({ kind: 'scan', parts: step.parts, expiresAt: step.expiresAt });
          }}
          testID="early-next"
        />
      </View>
    );
  }
  return (
    <View style={styles.block} testID="early-scan">
      {step.problem === undefined ? null : (
        <AppText variant="callout" accessibilityRole="alert">
          {vaultFlowCopy.failure(step.problem)}
        </AppText>
      )}
      <ScanStage
        permission={props.permission}
        onRequestPermission={props.onRequestPermission}
        renderCamera={props.renderCamera}
        readText={props.readText}
        hint={text.answerHint}
        testID="early-answer"
        onParts={(parts) => {
          setStep({ kind: 'sending' });
          void service.finishEarlyRelease(parts).then((result) => {
            if (result.ok) {
              props.onReleased();
              return;
            }
            // A wrong scan leaves the request open for the right one; only an expired one is over.
            if (result.reason === 'expired') setStep({ kind: 'failed', reason: result.reason });
            else
              setStep({
                kind: 'scan',
                parts: step.parts,
                expiresAt: step.expiresAt,
                problem: result.reason,
              });
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: theme.space['3'] },
  center: { textAlign: 'center' },
});

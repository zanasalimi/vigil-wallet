import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { HoldButton } from '../../components/HoldButton';
import { ProgressLine } from '../../components/ProgressLine';
import type { SlowOpPhase } from '../../components/slowOp';
import { vaultActionCopy } from '../../copy/vaultActions';
import { formatTokenDetail } from '../../money/amount';
import type { CameraPermission } from '../../pairing/camera';
import { FrameQr } from '../../pairing/FrameQr';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { formatCountdown } from '../../vaults/format';
import type { ReleaseRequest } from '../service';
import type { FailReason } from '../types';
import { ScanStage } from './ScanStage';

const text = vaultActionCopy.release;

export type ReleaseStage =
  | { kind: 'scan' }
  | { kind: 'verifying' }
  | { kind: 'review'; request: ReleaseRequest }
  | { kind: 'releasing' }
  | { kind: 'answer'; frames: readonly string[] }
  /** `replacement` when the failed answer was to a request to replace this guardian. */
  | { kind: 'error'; reason: FailReason; replacement?: boolean };

export interface ReleaseViewProps {
  stage: ReleaseStage;
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  onParts: (parts: readonly string[]) => void;
  readText: () => Promise<string>;
  symbol: string;
  decimals: number;
  /** Seconds left before the owner's request stops working. */
  secondsLeft: number;
  phase: SlowOpPhase;
  onRelease: () => void;
  onDecline: () => void;
  onKeepWaiting: () => void;
  onRetry: () => void;
  onShare: (text: string) => void;
  onClose: () => void;
}

const shortAddress = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

function errorWords(reason: FailReason, replacement: boolean): string {
  if (reason === 'invalid') return text.invalid;
  if (reason === 'expired') return text.expired;
  if (reason === 'offline') return replacement ? text.replacementOffline : text.offline;
  if (reason === 'stale') return text.stale;
  if (reason === 'mismatch') return text.mismatch;
  return replacement ? text.replacementError : text.error;
}

/** The guardian's side of an early release: read the request, check who asks, hold to answer. */
export function ReleaseView(props: ReleaseViewProps) {
  const { stage } = props;
  const body = (() => {
    switch (stage.kind) {
      case 'scan':
        return (
          // A pasted request runs to several lines and the field grows with it, so the page
          // scrolls to keep the Use text button reachable.
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            testID="release-scan-page"
          >
            <ScanStage
              permission={props.permission}
              onRequestPermission={props.onRequestPermission}
              renderCamera={props.renderCamera}
              onParts={props.onParts}
              readText={props.readText}
              testID="release-scan"
              hint={text.scanHint}
            />
          </ScrollView>
        );
      case 'verifying':
        return (
          <ProgressLine
            phase={props.phase === 'idle' ? 'explain' : props.phase}
            words={text.verifying}
            actions={[{ label: text.tryAgain, onPress: props.onRetry }]}
          />
        );
      case 'review': {
        const expired = props.secondsLeft <= 0;
        const { request } = stage;
        return (
          <View style={styles.block}>
            {request.kind === 'replacement' ? (
              <AppText variant="callout" color="secondary">
                {text.replacementBody(request.ownerName)}
              </AppText>
            ) : (
              <>
                <AppText variant="callout" color="secondary">
                  {text.body(request.ownerName)}
                </AppText>
                <View style={styles.card}>
                  <AppText variant="subhead" color="secondary">
                    {text.amountLabel}
                  </AppText>
                  <AppText variant="title-2" testID="release-amount">
                    {`${formatTokenDetail(request.value, props.decimals)} ${props.symbol}`}
                  </AppText>
                  <AppText variant="subhead" color="secondary">
                    {text.toLabel}
                  </AppText>
                  <AppText variant="callout">{shortAddress(request.to)}</AppText>
                </View>
              </>
            )}
            <AppText
              variant="callout"
              color="secondary"
              style={expired ? styles.danger : undefined}
            >
              {expired ? text.expired : text.expires(formatCountdown(props.secondsLeft))}
            </AppText>
            <HoldButton
              verb={request.kind === 'replacement' ? text.replacementHold : 'release'}
              variant="primary"
              size="lg"
              state={expired ? 'disabled' : 'default'}
              onConfirm={props.onRelease}
              testID="release-hold"
            />
            <Button
              label={request.kind === 'replacement' ? text.replacementDecline : text.decline}
              variant="ghost"
              size="lg"
              width="full"
              onPress={props.onDecline}
            />
          </View>
        );
      }
      case 'releasing':
        return (
          <ProgressLine
            phase={props.phase}
            words={text.releasing}
            actions={[{ label: text.keepWaiting, onPress: props.onKeepWaiting }]}
          />
        );
      case 'answer':
        return (
          <View style={styles.block}>
            <AppText variant="callout" color="secondary">
              {text.answerBody}
            </AppText>
            <FrameQr parts={stage.frames} onShare={props.onShare} />
            <Button
              label={text.done}
              variant="primary"
              size="lg"
              width="full"
              onPress={props.onClose}
            />
          </View>
        );
      case 'error':
        return (
          <EmptyState
            mood="warn"
            title={errorWords(stage.reason, stage.replacement === true)}
            body=""
            actionLabel={text.tryAgain}
            onAction={props.onRetry}
          />
        );
    }
  })();
  return (
    <Screen
      padded
      title={
        stage.kind === 'answer'
          ? text.answerTitle
          : stage.kind === 'scan'
            ? text.scanTitle
            : (stage.kind === 'review' && stage.request.kind === 'replacement') ||
                (stage.kind === 'error' && stage.replacement === true)
              ? text.replacementTitle
              : text.title
      }
      onBack={props.onClose}
    >
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  danger: { color: theme.color.status.danger },
  block: { gap: theme.space['4'] },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    gap: theme.space['1'],
    padding: theme.space['4'],
  },
});

import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { copy } from '../copy/copy';
import { FrameQr } from '../pairing/FrameQr';
import { FrameScan, type FrameScanProps } from '../pairing/FrameScan';
import { Screen } from '../screens/Screen';
import { theme } from '../theme';
import { formatCountdown } from './format';
import type { ReplaceFailure, ReplaceState } from './replace';

/** Ends where trying again cannot help: the cause is not something a retry changes. */
const final: readonly ReplaceFailure[] = ['unavailable', 'locked', 'blocked', 'cancelled'];

export interface ReplaceViewProps extends Omit<FrameScanProps, 'title' | 'onFrame' | 'testID'> {
  state: ReplaceState;
  /** The guardian being replaced and the one that paired to take its place. */
  oldLabel: string;
  newLabel: string;
  /** Time left on the request, from the screen's clock. */
  remainingMs: number;
  /** True while no network source answers. */
  offline: boolean;
  onStart: () => void;
  /** Pairs another phone in place of the new one, for when that phone was lost or reset. */
  onPairAgain: () => void;
  onAnswer: (parts: string[]) => void;
  onShareFrames: (text: string) => void;
  onCancel: () => void;
  /** Clears a finished attempt so another can begin. */
  onDismiss: () => void;
  onClose: () => void;
}

function failureText(reason: ReplaceFailure): string {
  const text = copy.replaceGuardian.failure;
  switch (reason) {
    case 'would-fail':
      return text.wouldFail;
    case 'short-of-fee':
      return text.shortOfFee;
    case 'unavailable':
    case 'offline':
    case 'locked':
    case 'cancelled':
    case 'blocked':
    case 'mismatch':
    case 'stale':
    case 'expired':
    case 'tampered':
    case 'unreadable':
    case 'reverted':
    case 'different':
    case 'refused':
    case 'unconfirmed':
    case 'failed':
      return text[reason];
  }
}

/** The main phone's side of replacing the guardian: the old guardian approves its own replacement on its screen. */
export function ReplaceView(props: ReplaceViewProps) {
  const text = copy.replaceGuardian;
  const { stage } = props.state;
  return (
    <Screen title={text.title} onBack={props.onClose}>
      {props.offline && stage.kind !== 'done' ? (
        <View style={styles.banner}>
          <Banner
            variant="info"
            title={copy.pairing.offlineTitle}
            message={text.failure.offline}
            testID="replace-offline"
          />
        </View>
      ) : null}
      <Body {...props} />
    </Screen>
  );
}

function Progress({ title, body, testID }: { title: string; body: string; testID: string }) {
  return (
    <View style={styles.centered}>
      <EmptyState mood="scan" title={title} body={body} testID={testID} />
    </View>
  );
}

function Body(props: ReplaceViewProps): ReactNode {
  const text = copy.replaceGuardian;
  const { stage, notice } = props.state;
  switch (stage.kind) {
    case 'idle':
      return (
        <View style={styles.centered} testID="replace-ready">
          <EmptyState
            mood="idle"
            title={text.readyTitle}
            body={text.readyBody(props.oldLabel, props.newLabel)}
            testID="replace-ready-body"
          />
          <Button label={text.ask} width="full" onPress={props.onStart} testID="replace-start" />
          <Button
            label={text.pairAgain}
            variant="secondary"
            width="full"
            onPress={props.onPairAgain}
            testID="replace-pair-again"
          />
        </View>
      );
    case 'signing':
      return (
        <Progress title={text.signingTitle} body={text.signingBody} testID="replace-signing" />
      );
    case 'submitting':
      return (
        <Progress
          title={text.submittingTitle}
          body={text.submittingBody}
          testID="replace-submitting"
        />
      );
    case 'confirming':
      return (
        <Progress
          title={text.confirmingTitle}
          body={text.confirmingBody}
          testID="replace-confirming"
        />
      );
    case 'waiting': {
      const left = formatCountdown(Math.max(0, Math.floor(props.remainingMs / 1000)));
      return (
        <ScrollView contentContainerStyle={styles.content} testID="replace-waiting">
          <AppText variant="title-1" accessibilityRole="header">
            {text.waitingTitle(stage.guardianLabel)}
          </AppText>
          <AppText color="secondary">{text.waitingBody(stage.guardianLabel)}</AppText>
          <AppText
            variant="headline"
            accessibilityLabel={copy.release.timeLeftLabel(left)}
            testID="replace-time-left"
          >
            {copy.release.timeLeft(left)}
          </AppText>
          <FrameQr parts={stage.parts} onShare={props.onShareFrames} />
          <AppText variant="title-3" accessibilityRole="header">
            {text.scanTitle}
          </AppText>
          <AppText color="secondary">{text.scanBody}</AppText>
          {notice === null ? null : (
            <>
              <Announce message={text.failure[notice]} />
              <Banner
                variant="warning"
                title={text.failedTitle}
                message={text.failure[notice]}
                testID="replace-notice"
              />
            </>
          )}
          <FrameScan
            title={text.scanTitle}
            permission={props.permission}
            onRequestPermission={props.onRequestPermission}
            onOpenSettings={props.onOpenSettings}
            renderCamera={props.renderCamera}
            readText={props.readText}
            onFrame={props.onAnswer}
            testID="replace-scan"
          />
          <Button
            label={text.cancel}
            variant="secondary"
            width="full"
            onPress={props.onCancel}
            testID="replace-cancel"
          />
          <AppText variant="footnote" color="secondary" testID="replace-cancel-note">
            {text.cancelNote}
          </AppText>
        </ScrollView>
      );
    }
    case 'done':
      return (
        <ScrollView contentContainerStyle={styles.content} testID="replace-done-screen">
          <AppText variant="title-1" accessibilityRole="header">
            {text.doneTitle}
          </AppText>
          <AppText color="secondary">{text.doneBody(stage.guardianLabel)}</AppText>
          {stage.handover === null ? (
            <AppText color="secondary">{text.handoverUnavailable}</AppText>
          ) : (
            <>
              <AppText variant="title-3" accessibilityRole="header">
                {text.handoverTitle}
              </AppText>
              <AppText color="secondary">{text.handoverBody}</AppText>
              <FrameQr parts={stage.handover} onShare={props.onShareFrames} />
            </>
          )}
          <Button label={text.done} width="full" onPress={props.onClose} testID="replace-done" />
        </ScrollView>
      );
    case 'failed': {
      const retry = !final.includes(stage.reason);
      return (
        <View style={styles.centered}>
          <EmptyState
            icon="warning"
            title={stage.reason === 'expired' ? text.expiredTitle : text.failedTitle}
            body={failureText(stage.reason)}
            testID="replace-failed"
          />
          {stage.reasons === undefined ? null : (
            <AppText variant="footnote" color="secondary" testID="replace-reasons">
              {stage.reasons.join(' ')}
            </AppText>
          )}
          <Button
            label={
              !retry
                ? text.close
                : stage.reason === 'unconfirmed' || stage.reason === 'refused'
                  ? text.checkAgain
                  : text.startAgain
            }
            width="full"
            onPress={retry ? props.onDismiss : props.onClose}
            testID={retry ? 'replace-again' : 'replace-close'}
          />
        </View>
      );
    }
  }
}

const styles = StyleSheet.create({
  banner: { paddingHorizontal: theme.space['screen-gutter'], paddingBottom: theme.space['3'] },
  content: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    gap: theme.space['4'],
    padding: theme.space['screen-gutter'],
  },
});

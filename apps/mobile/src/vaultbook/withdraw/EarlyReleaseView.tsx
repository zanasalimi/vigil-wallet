import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { GuardianMark } from '../../components/GuardianMark';
import { HoldButton } from '../../components/HoldButton';
import { Icon } from '../../components/Icon';
import { NumberedSteps } from '../../components/NumberedSteps';
import { ProgressLine } from '../../components/ProgressLine';
import type { SlowOpPhase } from '../../components/slowOp';
import { StatusCard } from '../../components/StatusCard';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import type { CameraPermission } from '../../pairing/camera';
import { FrameQr } from '../../pairing/FrameQr';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { ScanStage } from '../actions/ScanStage';
import { clock } from '../clock';
import type { FailReason } from '../types';

const text = vaultFlowCopy.earlyRelease;

export type EarlyStage =
  | { kind: 'intro'; problem: FailReason | null }
  | { kind: 'signing' }
  | { kind: 'show'; parts: readonly string[]; secondsLeft: number }
  | { kind: 'scan'; secondsLeft: number; problem: FailReason | null }
  | { kind: 'checking' }
  | { kind: 'done' }
  | { kind: 'expired'; parts: readonly string[] }
  | { kind: 'failed'; reason: FailReason; parts: readonly string[] };

export interface EarlyReleaseViewProps {
  stage: EarlyStage;
  guardianName: string;
  walletName: string;
  /** The amount with its symbol, as it was signed. */
  amount: string;
  /** The vault's normal wait, which keeps being available. */
  hours: number;
  phase: SlowOpPhase;
  permission: CameraPermission;
  onRequestPermission: () => void;
  renderCamera: (onCode: (data: string) => void) => ReactNode;
  readText: () => Promise<string>;
  onSign: () => void;
  onCopy: () => void;
  onNewCode: () => void;
  onScanAnswer: () => void;
  onShowCode: () => void;
  onParts: (parts: readonly string[]) => void;
  onRetry: () => void;
  onDone: () => void;
  onBack: () => void;
}

function Intro(props: EarlyReleaseViewProps & { stage: { kind: 'intro' | 'signing' } }) {
  const { guardianName: guardian, stage } = props;
  const problem = stage.kind === 'intro' ? stage.problem : null;
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      testID="early-intro"
    >
      <AppText variant="title-2" accessibilityRole="header">
        {text.heading(guardian)}
      </AppText>
      <AppText color="secondary">{text.body(guardian, props.hours)}</AppText>
      <NumberedSteps
        steps={[
          { title: text.stepSign, hint: text.stepSignHint },
          { title: text.stepApprove(guardian), hint: text.stepApproveHint(guardian) },
          {
            title: text.stepArrive(props.amount, props.walletName),
            hint: text.stepArriveHint(guardian),
          },
        ]}
      />
      <Banner variant="warning" title={text.askTitle(guardian)} message={text.askBody(guardian)} />
      <HoldButton
        verb={text.holdVerb(guardian)}
        state={stage.kind === 'signing' ? 'loading' : problem === null ? 'default' : 'error'}
        onConfirm={props.onSign}
        testID="early-hold"
      />
      {problem === null ? null : (
        <AppText color="secondary" accessibilityRole="alert" testID="early-problem">
          {vaultFlowCopy.failure(problem)}
        </AppText>
      )}
      {stage.kind === 'signing' ? (
        <AppText color="secondary" accessibilityLiveRegion="polite">
          {text.signing}
        </AppText>
      ) : null}
    </ScrollView>
  );
}

function CodePage(props: EarlyReleaseViewProps) {
  const { guardianName: guardian, stage } = props;
  if (stage.kind !== 'show' && stage.kind !== 'expired' && stage.kind !== 'failed') return null;
  const parts = stage.parts;
  const live = stage.kind === 'show';
  const failed = stage.kind === 'failed';
  const pending = failed && stage.reason === 'unconfirmed';
  const caption = live
    ? text.expires(clock(stage.secondsLeft))
    : failed
      ? text.codeGone
      : text.expiredTitle;
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.content}
      testID="early-code"
    >
      <AppText variant="title-2" accessibilityRole="header">
        {text.showTitle(guardian)}
      </AppText>
      <AppText color="secondary">{text.showPath(guardian, props.walletName)}</AppText>
      <View style={styles.center}>
        <FrameQr parts={parts} dimmed={!live} testID="early-qr" />
      </View>
      <AppText
        variant="callout"
        color="secondary"
        style={styles.centerText}
        accessibilityLiveRegion={live ? 'none' : 'polite'}
        testID="early-caption"
      >
        {caption}
      </AppText>
      {failed ? (
        <Banner
          variant="danger"
          title={pending ? text.unconfirmedTitle : text.failTitle}
          message={
            pending || stage.reason === 'sources-disagree'
              ? vaultFlowCopy.failure(stage.reason)
              : text.failBody(props.hours)
          }
          testID="early-fail"
        />
      ) : null}
      {live ? (
        <StatusCard
          icon="timer"
          busy
          title={text.waiting(guardian)}
          subtitle={text.waitingHint(guardian)}
          testID="early-status"
        />
      ) : failed ? (
        <StatusCard
          icon="shield"
          title={pending ? text.notConfirmed : text.notReleased}
          subtitle={pending ? text.unconfirmedHint : text.expiredHint}
          testID="early-status"
        />
      ) : (
        <StatusCard
          icon="timer"
          title={text.expiredStatus(guardian)}
          subtitle={text.expiredHint}
          testID="early-status"
        />
      )}
      {live ? (
        <AppText variant="footnote" color="secondary">
          {text.waitNote(guardian, props.hours)}
        </AppText>
      ) : null}
      {live ? (
        <>
          <Button
            label={text.scanAnswer(guardian)}
            width="full"
            onPress={props.onScanAnswer}
            testID="early-scan"
          />
          <View style={styles.pair}>
            <Button
              label={text.copy}
              variant="secondary"
              width="fill"
              icon={
                <Icon name="copy" size={theme.size['icon-sm']} color={theme.color.text.primary} />
              }
              onPress={props.onCopy}
              testID="early-copy"
            />
            <Button
              label={text.newCode}
              variant="secondary"
              width="fill"
              state="disabled"
              icon={
                <Icon
                  name="refresh"
                  size={theme.size['icon-sm']}
                  color={theme.color.text.primary}
                />
              }
              testID="early-new"
            />
          </View>
        </>
      ) : failed ? (
        pending ? (
          <Button label={text.done} width="full" onPress={props.onDone} testID="early-leave" />
        ) : (
          <Button label={text.retry} width="full" onPress={props.onRetry} testID="early-retry" />
        )
      ) : (
        <Button
          label={text.newCode}
          width="full"
          icon={
            <Icon name="refresh" size={theme.size['icon-sm']} color={theme.color.text.inverse} />
          }
          onPress={props.onNewCode}
          testID="early-new"
        />
      )}
    </ScrollView>
  );
}

function Done(props: EarlyReleaseViewProps) {
  const { guardianName: guardian } = props;
  return (
    <ScrollView
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={[styles.content, styles.centerBlock]}
      testID="early-done"
    >
      <GuardianMark size="lg" mood="ok" decorative />
      <AppText variant="callout" color="secondary" testID="early-approved">
        {text.approved(guardian)}
      </AppText>
      <AppText variant="title-1" accessibilityRole="header" style={styles.centerText}>
        {text.doneTitle(props.walletName)}
      </AppText>
      <AppText color="secondary" style={styles.centerText}>
        {text.doneBody(props.amount, props.walletName, guardian, props.hours)}
      </AppText>
      <Button label={text.done} width="full" onPress={props.onDone} testID="early-done-button" />
    </ScrollView>
  );
}

/** The owner's side of releasing now: sign, show the code, take the guardian's answer, wait for the chain. */
export function EarlyReleaseView(props: EarlyReleaseViewProps) {
  const { stage } = props;
  const body = (() => {
    switch (stage.kind) {
      case 'intro':
      case 'signing':
        return <Intro {...props} stage={stage} />;
      case 'show':
      case 'expired':
      case 'failed':
        return <CodePage {...props} />;
      case 'scan':
        return (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.content}
            testID="early-answer-page"
          >
            {stage.problem === null ? null : (
              <AppText variant="callout" accessibilityRole="alert" testID="early-answer-problem">
                {vaultFlowCopy.failure(stage.problem)}
              </AppText>
            )}
            <ScanStage
              permission={props.permission}
              onRequestPermission={props.onRequestPermission}
              renderCamera={props.renderCamera}
              readText={props.readText}
              hint={text.scanHint(props.guardianName)}
              testID="early-answer"
              onParts={props.onParts}
            />
            <Button
              label={text.scanBack}
              variant="ghost"
              width="full"
              onPress={props.onShowCode}
              testID="early-back-to-code"
            />
          </ScrollView>
        );
      case 'checking':
        return (
          <View style={styles.content} testID="early-checking">
            <ProgressLine
              phase={props.phase === 'idle' ? 'explain' : props.phase}
              words={text.checking(props.guardianName)}
              stuckWords={text.confirming}
            />
          </View>
        );
      case 'done':
        return <Done {...props} />;
    }
  })();
  return (
    <Screen
      padded
      {...(stage.kind === 'done' || stage.kind === 'checking'
        ? {}
        : { title: text.title, onBack: props.onBack })}
    >
      {body}
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'], paddingBottom: theme.space['8'] },
  center: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
  centerBlock: { alignItems: 'center', paddingTop: theme.space['8'] },
  pair: { flexDirection: 'row', gap: theme.space['3'] },
});

import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { Address } from 'viem';

import { parseRecipient } from '../address/address';
import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { TextField } from '../components/TextField';
import { copy } from '../copy/copy';
import { parseUnits } from '../money/amount';
import { FrameQr } from '../pairing/FrameQr';
import { FrameScan, type FrameScanProps } from '../pairing/FrameScan';
import { Screen } from '../screens/Screen';
import { theme } from '../theme';
import { formatCountdown } from './format';
import type { ReleaseFailure, ReleaseState } from './release';
import { releaseFailureText } from './releaseNotice';

/** Ends where starting over cannot help: the cause is not something a retry changes. */
const final: readonly ReleaseFailure[] = ['unavailable', 'locked', 'blocked', 'cancelled'];

export interface ReleaseViewProps extends Omit<FrameScanProps, 'title' | 'onFrame' | 'testID'> {
  state: ReleaseState;
  symbol: string;
  decimals: number;
  /** Time left on the request, from the screen's clock. */
  remainingMs: number;
  /** True while no network source answers. */
  offline: boolean;
  onStart: (input: { to: Address; value: bigint }) => void;
  onAnswer: (parts: string[]) => void;
  onShareFrames: (text: string) => void;
  onCancel: () => void;
  /** Clears a finished attempt so a new one can begin. */
  onDismiss: () => void;
  onClose: () => void;
}

/** The main phone's side of a withdrawal that both phones sign. */
export function ReleaseView(props: ReleaseViewProps) {
  const text = copy.release;
  const { stage } = props.state;
  return (
    <Screen title={text.title} onBack={props.onClose}>
      {props.offline && stage.kind !== 'sent' ? (
        <View style={styles.banner}>
          <Banner
            variant="info"
            title={copy.pairing.offlineTitle}
            message={text.failure.offline}
            testID="release-offline"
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

function Body(props: ReleaseViewProps): ReactNode {
  const text = copy.release;
  const { stage, notice } = props.state;
  switch (stage.kind) {
    case 'idle':
      return <Form {...props} />;
    case 'signing':
      return (
        <Progress title={text.signingTitle} body={text.signingBody} testID="release-signing" />
      );
    case 'submitting':
      return (
        <Progress
          title={text.submittingTitle}
          body={text.submittingBody}
          testID="release-submitting"
        />
      );
    case 'waiting': {
      const left = formatCountdown(Math.max(0, Math.floor(props.remainingMs / 1000)));
      return (
        <ScrollView contentContainerStyle={styles.content} testID="release-waiting">
          <AppText variant="title-1" accessibilityRole="header">
            {text.waitingTitle}
          </AppText>
          <AppText color="secondary">{text.waitingBody}</AppText>
          <AppText
            variant="headline"
            accessibilityLabel={text.timeLeftLabel(left)}
            testID="release-time-left"
          >
            {text.timeLeft(left)}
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
                testID="release-notice"
              />
            </>
          )}
          <View style={styles.scan}>
            <FrameScan
              title={text.scanTitle}
              permission={props.permission}
              onRequestPermission={props.onRequestPermission}
              onOpenSettings={props.onOpenSettings}
              renderCamera={props.renderCamera}
              readText={props.readText}
              onFrame={props.onAnswer}
              testID="release-scan"
            />
          </View>
          <Button
            label={text.cancel}
            variant="secondary"
            width="full"
            onPress={props.onCancel}
            testID="release-cancel"
          />
          <AppText variant="footnote" color="secondary" testID="release-cancel-note">
            {text.cancelNote}
          </AppText>
        </ScrollView>
      );
    }
    case 'sent':
      return (
        <View style={styles.centered}>
          <EmptyState
            mood="ok"
            title={text.sentTitle}
            body={text.sentBody(`${stage.hash.slice(0, 10)}…${stage.hash.slice(-6)}`)}
            testID="release-sent"
          />
          <Button label={text.done} width="full" onPress={props.onClose} testID="release-done" />
        </View>
      );
    case 'failed': {
      const retry = !final.includes(stage.reason);
      return (
        <View style={styles.centered}>
          <EmptyState
            icon="warning"
            title={stage.reason === 'expired' ? text.expiredTitle : text.failedTitle}
            body={releaseFailureText(stage.reason)}
            testID="release-failed"
          />
          {stage.reasons === undefined ? null : (
            <AppText variant="footnote" color="secondary" testID="release-reasons">
              {stage.reasons.join(' ')}
            </AppText>
          )}
          <Button
            label={retry ? text.startAgain : text.close}
            width="full"
            onPress={retry ? props.onDismiss : props.onClose}
            testID={retry ? 'release-again' : 'release-close'}
          />
        </View>
      );
    }
  }
}

function Form(props: ReleaseViewProps) {
  const text = copy.release;
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const recipient = parseRecipient(to);
  const parsed = parseUnits(amount, props.decimals);
  const ready = recipient.kind === 'address' && parsed.ok && parsed.value > 0n;
  return (
    <ScrollView
      contentContainerStyle={styles.content}
      testID="release-form"
      keyboardShouldPersistTaps="handled"
    >
      <AppText color="secondary">{text.formNote}</AppText>
      <TextField
        label={text.to}
        value={to}
        onChangeText={setTo}
        autoCapitalize="none"
        autoCorrect={false}
        {...(to.trim() !== '' && recipient.kind !== 'address' ? { error: text.invalidTo } : {})}
        testID="release-to"
      />
      <TextField
        label={text.amount(props.symbol)}
        value={amount}
        onChangeText={setAmount}
        keyboardType="decimal-pad"
        {...(amount !== '' && (!parsed.ok || parsed.value === 0n)
          ? { error: text.invalidAmount }
          : {})}
        testID="release-amount"
      />
      <Button
        label={text.ask}
        width="full"
        state={ready ? 'default' : 'disabled'}
        onPress={() => {
          if (recipient.kind === 'address' && parsed.ok) {
            props.onStart({ to: recipient.address, value: parsed.value });
          }
        }}
        testID="release-start"
      />
    </ScrollView>
  );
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
  scan: { height: theme.size['qr-code'] },
});

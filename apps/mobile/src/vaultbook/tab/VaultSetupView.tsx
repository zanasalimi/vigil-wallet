import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { CheckRow } from '../../components/CheckRow';
import { ProgressLine } from '../../components/ProgressLine';
import { RadioCard } from '../../components/RadioCard';
import type { SlowOpPhase } from '../../components/slowOp';
import { TextField } from '../../components/TextField';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { vaultTabCopy } from '../../copy/vaults';
import { formatFeeCeiling } from '../../money/amount';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import type { DelayHours, Prerequisites, SetupStep } from '../service';
import type { FailReason } from '../types';

const text = vaultTabCopy.setup;
const nameLimit = 32;

export type VaultSetupStage =
  | { kind: 'form' }
  | { kind: 'working'; step: SetupStep }
  | { kind: 'failed'; reason?: FailReason }
  | { kind: 'mismatch' }
  | { kind: 'unfinished' };

// Only the reasons a person can act on are named; anything else stays the general sentence.
const failureSentence = (reason: FailReason | undefined): string => {
  if (reason === 'offline') return text.offline;
  if (reason === 'short-of-fee' || reason === 'owned-full' || reason === 'sources-disagree') {
    return vaultFlowCopy.failure(reason);
  }
  return text.failed;
};

export interface VaultSetupViewProps {
  stage: VaultSetupStage;
  /** Null while it is still being read. */
  prerequisites: Prerequisites | null;
  symbol: string;
  decimals: number;
  offline: boolean;
  phase: SlowOpPhase;
  onCreate: (input: { name: string; hours: DelayHours }) => void;
  onBackUp: () => void;
  onReceive: () => void;
  onRetry: () => void;
  /** Reads the fee balance again after it could not be checked. */
  onRecheck: () => void;
  onContinue: () => void;
  onKeepWaiting: () => void;
  onClose: () => void;
}

/** Setup inside the Vault tab: the choices, what is still missing, and the two steps of creating. */
export function VaultSetupView(props: VaultSetupViewProps) {
  const { stage, prerequisites } = props;
  const [name, setName] = useState('');
  const [hours, setHours] = useState<DelayHours>(48);

  const shortfall = prerequisites === null ? 0n : prerequisites.feeShortfall;
  const feesUnchecked = prerequisites !== null && shortfall === null;
  const missing: string[] = [];
  if (prerequisites !== null && !prerequisites.backedUp) missing.push(text.backUpFirst);
  if (shortfall !== null && shortfall > 0n) {
    missing.push(text.addFees(formatFeeCeiling(shortfall, props.decimals), props.symbol));
  }
  if (feesUnchecked) missing.push(text.needsFeeCheck);
  const reason = props.offline
    ? text.offline
    : missing.length > 0
      ? text.missing(missing.join(', '))
      : undefined;
  const blocked = prerequisites === null || reason !== undefined;

  const form = (
    <View style={styles.content}>
      <TextField
        label={text.nameLabel}
        value={name}
        onChangeText={(next) => {
          setName(next.slice(0, nameLimit));
        }}
        placeholder={text.namePlaceholder}
      />
      <View
        style={styles.group}
        accessibilityRole="radiogroup"
        accessibilityLabel={text.delayLabel}
      >
        {([24, 48] as const).map((option) => (
          <RadioCard
            key={option}
            title={text.delay(option)}
            subtitle={text.delaySub(option)}
            selected={hours === option}
            onSelect={() => {
              setHours(option);
            }}
          />
        ))}
        <AppText variant="callout" color="secondary">
          {text.delayHint}
        </AppText>
      </View>
      <View style={styles.group}>
        <AppText variant="headline" accessibilityRole="header">
          {text.prerequisites}
        </AppText>
        <CheckRow
          label={text.backedUp}
          state={prerequisites === null ? 'loading' : prerequisites.backedUp ? 'pass' : 'fail'}
        />
        <CheckRow
          label={text.fees}
          state={prerequisites === null ? 'loading' : shortfall === 0n ? 'pass' : 'fail'}
          {...(feesUnchecked ? { word: text.feesUncheckedWord } : {})}
        />
        {prerequisites !== null && !prerequisites.backedUp ? (
          <Button label={text.backUpNow} variant="secondary" onPress={props.onBackUp} />
        ) : null}
        {feesUnchecked ? (
          <>
            <AppText variant="callout" color="secondary">
              {text.feesUnchecked}
            </AppText>
            <Button label={text.checkAgain} variant="secondary" onPress={props.onRecheck} />
          </>
        ) : null}
        {shortfall !== null && shortfall > 0n ? (
          <>
            <AppText variant="callout" color="secondary">
              {text.addFees(formatFeeCeiling(shortfall, props.decimals), props.symbol)}
            </AppText>
            <Button label={text.receive} variant="secondary" onPress={props.onReceive} />
          </>
        ) : null}
      </View>
      <Button
        label={text.create}
        state={blocked ? 'disabled' : 'default'}
        {...(reason === undefined ? {} : { reason })}
        onPress={() => {
          props.onCreate({ name: name.trim(), hours });
        }}
      />
    </View>
  );

  const working = (step: SetupStep) => (
    <View style={styles.content}>
      <CheckRow label={text.creating} state={step === 'creating' ? 'loading' : 'pass'} />
      <CheckRow label={text.confirming} state={step === 'confirming' ? 'loading' : 'fail'} />
      <ProgressLine
        phase={props.phase}
        words={step === 'creating' ? text.creatingExplain : text.confirmingExplain}
        stuckWords={text.safeToLeave}
        actions={[{ label: text.keepWaiting, onPress: props.onKeepWaiting }]}
      />
    </View>
  );

  const body = (() => {
    switch (stage.kind) {
      case 'form':
        return form;
      case 'working':
        return working(stage.step);
      case 'failed':
        return (
          <View style={styles.content}>
            <AppText variant="body" accessibilityRole="alert">
              {failureSentence(stage.reason)}
            </AppText>
            <Button label={text.tryAgain} onPress={props.onRetry} />
          </View>
        );
      case 'mismatch':
        return <Banner variant="danger" title={text.mismatch} message="" testID="setup-mismatch" />;
      case 'unfinished':
        return (
          <View style={styles.content}>
            <AppText variant="title-3" accessibilityRole="header">
              {text.unfinishedTitle}
            </AppText>
            <AppText variant="callout" color="secondary">
              {text.unfinishedBody}
            </AppText>
            <Button label={text.continue} onPress={props.onContinue} />
          </View>
        );
    }
  })();

  return (
    <Screen title={text.title} {...(stage.kind === 'working' ? {} : { onBack: props.onClose })}>
      <ScreenScroll>{body}</ScreenScroll>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'], paddingTop: theme.space['2'] },
  group: { gap: theme.space['3'] },
});

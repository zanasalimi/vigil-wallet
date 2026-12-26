import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Announce } from '../../components/Announce';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { GuardianMark } from '../../components/GuardianMark';
import { haptic } from '../../components/haptics';
import { Icon } from '../../components/Icon';
import { tokenLogoSizeSmall } from '../../components/metrics';
import { ProgressLine } from '../../components/ProgressLine';
import type { SlowOpPhase } from '../../components/slowOp';
import { Row } from '../../components/Row';
import { Spinner } from '../../components/Spinner';
import { TokenAvatar } from '../../components/TokenAvatar';
import { sendCopy } from '../../copy/send';
import { groupDigits } from '../../money/amount';
import { stampIn } from '../../motion/rise';
import type { NetworkFeeText } from '../../send/feeText';
import { theme } from '../../theme';
import { networkLogoOf } from '../../tokens/logos';

export type SuccessView =
  { kind: 'sending' } | { kind: 'sent' } | { kind: 'error'; offline: boolean };

/** What the chain reported once the transaction landed; absent until it has. */
export interface SentConfirmation {
  /** A transaction that ran and failed is in a block and still costs its fee. */
  kind: 'confirmed' | 'reverted';
  blockNumber: bigint;
  tookSeconds: number;
  /** The fee actually paid, "0.0000031 ETH". */
  feeExact: string;
  /** Its dollar value; absent where the network has no price. */
  feeFiat?: string;
}

export interface SuccessStepProps {
  view: SuccessView;
  /** "0.2500 ETH". */
  amount: string;
  /** The name the person gave, or the short address. */
  to: string;
  /** The dollar value of the amount, null when the network has no price. */
  fiat: string | null;
  /** The wallet it was sent from. */
  from: string;
  networkName: string;
  chainId: number;
  fee: NetworkFeeText;
  onDone: () => void;
  onRetry: () => void;
  /** Where the broadcast is on the slow ladder, while the view is `sending`. */
  phase?: SlowOpPhase;
  onKeepWaiting?: () => void;
  /** Leaves for Activity while the broadcast is still going; the send is recorded when it lands. */
  onCheckLater?: () => void;
  /** Copies the explorer link for the transaction; absent when the network has none. */
  onCopyLink?: () => void;
  confirmation?: SentConfirmation | null;
  /** Present for a recipient that is not in the address book yet, or was saved from this page. */
  contact?: { savedAs: string | null; onSave: () => void };
}

/** One fee at a time: the estimate until the chain answers, then what was actually paid. */
function feeValues(
  fee: NetworkFeeText,
  confirmation: SentConfirmation | null,
): { value: string; subValue?: string } {
  if (confirmation !== null) {
    return confirmation.feeFiat === undefined
      ? { value: confirmation.feeExact }
      : { value: confirmation.feeFiat, subValue: confirmation.feeExact };
  }
  // With no price the headline is the ceiling itself, so it is shown once and called a ceiling.
  return fee.exact.endsWith(fee.headline)
    ? { value: sendCopy.checks.feeValue(fee.exact) }
    : { value: sendCopy.checks.feeValue(fee.headline), subValue: fee.exact };
}

/** Between the two marks of the shared ladder, the words change once more at five seconds. */
export const sendingLateAfterMs = 5000;

export function SuccessStep({
  view,
  amount,
  to,
  fiat,
  from,
  networkName,
  chainId,
  fee,
  onDone,
  onRetry,
  phase = 'idle',
  onKeepWaiting,
  onCheckLater,
  onCopyLink,
  confirmation = null,
  contact,
}: SuccessStepProps) {
  const [copied, setCopied] = useState(false);
  const sent = view.kind === 'sent';
  const reverted = sent && confirmation?.kind === 'reverted';
  useEffect(() => {
    if (!sent) return;
    haptic(reverted ? 'error' : 'success');
  }, [sent, reverted]);

  // The ladder has a step between 'Sending' and 'Still trying' that the shared one has no mark for.
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (view.kind !== 'sending') {
      setLate(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      setLate(true);
    }, sendingLateAfterMs);
    return () => {
      clearTimeout(timer);
    };
  }, [view.kind]);

  if (view.kind === 'sending') {
    const actions = [
      ...(onKeepWaiting === undefined
        ? []
        : [{ label: sendCopy.sent.keepWaiting, onPress: onKeepWaiting }]),
      ...(onCheckLater === undefined
        ? []
        : [{ label: sendCopy.sent.checkLater, onPress: onCheckLater }]),
    ];
    return (
      <View style={styles.step} testID="send-sending">
        <GuardianMark mood="scan" size="lg" decorative />
        <AppText variant="title-2" accessibilityRole="header">
          {sendCopy.sent.sending}
        </AppText>
        <AppText variant="display-md" style={styles.amount}>
          {amount}
        </AppText>
        <AppText variant="body" color="secondary" style={styles.centre}>
          {sendCopy.sent.to(to)}
        </AppText>
        <ProgressLine
          phase={phase}
          words={late ? sendCopy.sent.explain : sendCopy.sent.sending}
          stuckWords={sendCopy.sent.stuck}
          align="center"
          actions={actions}
        />
      </View>
    );
  }
  if (!sent) {
    return (
      <View style={styles.step}>
        <GuardianMark mood="warn" size="lg" decorative />
        <Banner
          variant="danger"
          title={sendCopy.sent.error}
          message={view.offline ? sendCopy.sent.errorOffline : sendCopy.checks.nothingSent}
          testID="send-error"
        />
        <Button label={sendCopy.sent.tryAgain} size="lg" onPress={onRetry} testID="send-retry" />
      </View>
    );
  }
  const networkLogo = networkLogoOf(chainId);
  return (
    <View style={styles.step}>
      <Announce message={reverted ? sendCopy.sent.failed : sendCopy.sent.body(amount, to)} />
      <GuardianMark mood={reverted ? 'warn' : 'happy'} size="lg" decorative />
      {reverted ? (
        <Banner
          variant="danger"
          title={sendCopy.sent.failed}
          message={sendCopy.sent.failedHint}
          testID="sent-failed"
        />
      ) : null}
      <View style={styles.summary}>
        <AppText variant="display" style={styles.centre} testID="sent-amount">
          {amount}
        </AppText>
        <AppText variant="body" color="secondary" style={styles.centre} testID="sent-to">
          {fiat === null ? sendCopy.sent.to(to) : sendCopy.sent.fiatTo(fiat, to)}
        </AppText>
        <AppText variant="callout" color="secondary" style={styles.centre} testID="sent-from">
          {sendCopy.sent.from(from)}
        </AppText>
      </View>
      <View style={styles.card} testID="sent-card">
        {confirmation === null ? (
          <View testID="sent-pending">
            <Row
              variant="transaction"
              dense
              title={sendCopy.sent.status}
              subtitle={sendCopy.sent.pendingHint}
              leading={
                <View style={styles.plate}>
                  <Spinner size={theme.size['icon-sm']} />
                </View>
              }
            />
          </View>
        ) : confirmation.kind === 'reverted' ? (
          <View testID="sent-reverted">
            <Row
              variant="transaction"
              dense
              title={sendCopy.sent.failedRow}
              subtitle={sendCopy.sent.block(
                groupDigits(confirmation.blockNumber.toString()),
                confirmation.tookSeconds,
              )}
              leading={
                <Animated.View entering={stampIn} style={[styles.plate, styles.dangerPlate]}>
                  <Icon
                    name="alert"
                    size={theme.size['icon-sm']}
                    color={theme.color.status.danger}
                  />
                </Animated.View>
              }
            />
          </View>
        ) : (
          <View testID="sent-confirmed">
            <Row
              variant="transaction"
              dense
              title={sendCopy.sent.confirmed}
              subtitle={sendCopy.sent.block(
                groupDigits(confirmation.blockNumber.toString()),
                confirmation.tookSeconds,
              )}
              leading={
                <Animated.View entering={stampIn} style={[styles.plate, styles.safePlate]}>
                  <Icon name="check" size={theme.size['icon-sm']} color={theme.color.status.safe} />
                </Animated.View>
              }
            />
          </View>
        )}
        <Row
          variant="transaction"
          dense
          title={sendCopy.checks.network}
          leading={
            <TokenAvatar
              size="sm"
              symbol={networkName}
              {...(networkLogo === undefined ? {} : { logo: networkLogo })}
            />
          }
          value={networkName}
        />
        <Row
          variant="transaction"
          dense
          oneLine
          title={sendCopy.sent.fee}
          leading={
            <View style={styles.plate}>
              <Icon name="gas" size={theme.size['icon-sm']} color={theme.color.text.primary} />
            </View>
          }
          {...feeValues(fee, confirmation)}
        />
      </View>
      <View style={styles.actions}>
        {onCopyLink === undefined ? null : (
          <Button
            variant="secondary"
            size="md"
            label={copied ? sendCopy.sent.copied : sendCopy.sent.copyLink}
            icon={
              <Animated.View key={copied ? 'done' : 'ready'} entering={stampIn}>
                <Icon
                  name={copied ? 'check' : 'copy'}
                  size={theme.size['icon-sm']}
                  color={theme.color.text.primary}
                />
              </Animated.View>
            }
            onPress={() => {
              onCopyLink();
              setCopied(true);
            }}
            testID="sent-copy-link"
          />
        )}
        {contact === undefined || reverted ? null : (
          <Button
            variant="secondary"
            size="md"
            label={
              contact.savedAs === null
                ? sendCopy.contacts.saveAs
                : sendCopy.contacts.savedAs(contact.savedAs)
            }
            state={contact.savedAs === null ? 'default' : 'disabled'}
            icon={
              <Icon name="userAdd" size={theme.size['icon-sm']} color={theme.color.text.primary} />
            }
            onPress={contact.onSave}
            testID="sent-save-contact"
          />
        )}
        <Button label={sendCopy.sent.done} size="lg" onPress={onDone} testID="sent-done" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  step: { alignItems: 'center', gap: theme.space['3'], paddingTop: theme.space['4'] },
  amount: { marginTop: theme.space['2'], textAlign: 'center' },
  centre: { textAlign: 'center' },
  summary: { alignItems: 'center', gap: theme.space['1'], marginTop: theme.space['4'] },
  card: {
    alignSelf: 'stretch',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    marginTop: theme.space['4'],
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['1.5'],
  },
  plate: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    height: tokenLogoSizeSmall,
    justifyContent: 'center',
    width: tokenLogoSizeSmall,
  },
  dangerPlate: { backgroundColor: theme.color.status['danger-bg'] },
  safePlate: { backgroundColor: theme.color.status['safe-bg'] },
  actions: { alignSelf: 'stretch', gap: theme.space['2'], marginTop: theme.space['2'] },
});

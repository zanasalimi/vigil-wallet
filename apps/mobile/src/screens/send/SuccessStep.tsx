import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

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
import type { NetworkFeeText } from '../../send/feeText';
import { theme } from '../../theme';
import { networkLogoOf } from '../../tokens/logos';

export type SuccessView =
  { kind: 'sending' } | { kind: 'sent' } | { kind: 'error'; offline: boolean };

export interface SuccessStepProps {
  view: SuccessView;
  /** "0.2500 ETH". */
  amount: string;
  /** "0x71C7…976F (Ana)" or just the short address. */
  to: string;
  networkName: string;
  chainId: number;
  fee: NetworkFeeText;
  onDone: () => void;
  onActivity: () => void;
  onRetry: () => void;
  /** Where the broadcast is on the slow ladder, while the view is `sending`. */
  phase?: SlowOpPhase;
  onKeepWaiting?: () => void;
  /** Leaves for Activity while the broadcast is still going; the send is recorded when it lands. */
  onCheckLater?: () => void;
  /** Opens the explorer through the system browser; absent when the network has none. */
  onExplorer?: () => void;
}

/** Between the two marks of the shared ladder, the words change once more at five seconds. */
export const sendingLateAfterMs = 5000;

export function SuccessStep({
  view,
  amount,
  to,
  networkName,
  chainId,
  fee,
  onDone,
  onActivity,
  onRetry,
  phase = 'idle',
  onKeepWaiting,
  onCheckLater,
  onExplorer,
}: SuccessStepProps) {
  const sent = view.kind === 'sent';
  useEffect(() => {
    if (sent) haptic('success');
  }, [sent]);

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
        <AppText variant="display" style={styles.amount}>
          {amount}
        </AppText>
        <AppText variant="body" color="secondary" style={styles.centre}>
          {sendCopy.sent.to(to)}
        </AppText>
        <ProgressLine
          phase={phase}
          words={late ? sendCopy.sent.explain : sendCopy.sent.sending}
          stuckWords={sendCopy.sent.stuck}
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
      <Announce message={sendCopy.sent.body(amount, to)} />
      <GuardianMark mood="happy" size="lg" decorative />
      <View style={styles.summary}>
        <AppText variant="display" style={styles.centre} testID="sent-amount">
          {amount}
        </AppText>
        <AppText variant="body" color="secondary" style={styles.centre} testID="sent-to">
          {sendCopy.sent.to(to)}
        </AppText>
      </View>
      <View style={styles.card} testID="sent-card">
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
          title={sendCopy.sent.fee}
          leading={
            <View style={styles.plate}>
              <Icon name="gas" size={theme.size['icon-sm']} color={theme.color.text.primary} />
            </View>
          }
          value={sendCopy.checks.feeValue(fee.headline)}
          subValue={fee.exact}
        />
      </View>
      <View style={styles.actions}>
        {onExplorer === undefined ? null : (
          <Button
            variant="secondary"
            size="md"
            label={sendCopy.sent.explorer}
            onPress={onExplorer}
            testID="sent-explorer"
          />
        )}
        <Button label={sendCopy.sent.done} size="lg" onPress={onDone} testID="sent-done" />
        <Button
          variant="ghost"
          label={sendCopy.sent.viewActivity}
          onPress={onActivity}
          testID="sent-activity"
        />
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
  actions: { alignSelf: 'stretch', gap: theme.space['2'], marginTop: theme.space['2'] },
});

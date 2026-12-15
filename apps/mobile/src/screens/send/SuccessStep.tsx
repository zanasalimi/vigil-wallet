import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';

import { Announce } from '../../components/Announce';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Disclosure } from '../../components/Disclosure';
import { GuardianMark } from '../../components/GuardianMark';
import { haptic } from '../../components/haptics';
import { Spinner } from '../../components/Spinner';
import { sendCopy } from '../../copy/send';
import { theme } from '../../theme';

export type SuccessView = { kind: 'sent' } | { kind: 'error'; offline: boolean };

export interface SuccessStepProps {
  view: SuccessView;
  /** "0.2500 ETH". */
  amount: string;
  /** "0x71C7…976F (Ana)" or just the short address. */
  to: string;
  networkName: string;
  onDone: () => void;
  onActivity: () => void;
  onRetry: () => void;
  /** Opens the explorer through the system browser; absent when the network has none. */
  onExplorer?: () => void;
}

export function SuccessStep({
  view,
  amount,
  to,
  networkName,
  onDone,
  onActivity,
  onRetry,
  onExplorer,
}: SuccessStepProps) {
  const sent = view.kind === 'sent';
  useEffect(() => {
    if (sent) haptic('success');
  }, [sent]);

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
  return (
    <View style={styles.step}>
      <Announce message={sendCopy.sent.body(amount, to)} />
      <GuardianMark mood="happy" size="lg" decorative />
      <AppText variant="title-2" accessibilityRole="header">
        {sendCopy.sent.title}
      </AppText>
      <AppText variant="display" style={styles.amount} testID="sent-amount">
        {amount}
      </AppText>
      <AppText variant="body" color="secondary" style={styles.centre} testID="sent-to">
        {sendCopy.sent.to(to)}
      </AppText>
      <View style={styles.pending} testID="sent-pending">
        <Spinner size={theme.size['icon-sm']} />
        <View style={styles.pendingText}>
          <AppText variant="callout">{sendCopy.sent.pending}</AppText>
          <AppText variant="footnote" color="secondary">
            {sendCopy.sent.pendingHint}
          </AppText>
        </View>
      </View>
      <Disclosure label={sendCopy.sent.details}>
        <View style={styles.fact}>
          <AppText variant="subhead" color="secondary">
            {sendCopy.checks.network}
          </AppText>
          <AppText variant="subhead">{networkName}</AppText>
        </View>
        {onExplorer === undefined ? null : (
          <Button
            variant="secondary"
            size="md"
            label={sendCopy.sent.explorer}
            onPress={onExplorer}
            testID="sent-explorer"
          />
        )}
      </Disclosure>
      <View style={styles.actions}>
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
  pending: {
    alignItems: 'center',
    alignSelf: 'stretch',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    flexDirection: 'row',
    gap: theme.space['3'],
    padding: theme.space['4'],
  },
  pendingText: { flex: 1 },
  fact: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: theme.space['2'],
  },
  actions: { alignSelf: 'stretch', gap: theme.space['2'], marginTop: theme.space['4'] },
});

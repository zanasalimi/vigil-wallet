import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { GuardianMark } from '../../components/GuardianMark';
import { ProgressLine } from '../../components/ProgressLine';
import type { SlowOpPhase } from '../../components/slowOp';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import type { FailReason } from '../types';

const text = vaultFlowCopy.join;

export type JoinStatus =
  | { kind: 'idle' }
  /** The guardian words are being checked or backed up first. */
  | { kind: 'gate' }
  | { kind: 'cancelled' }
  | { kind: 'checking' }
  | { kind: 'error'; reason: FailReason };

export interface JoinViewProps {
  status: JoinStatus;
  /** The most vaults this phone can guard, from the core. */
  max: number;
  /** Known once an invite has been read, for the expiry sentence. */
  ownerName?: string;
  phase: SlowOpPhase;
  offline: boolean;
  onScan: () => void;
  onEnter: () => void;
  onRetry: () => void;
  onClose: () => void;
}

function errorLine(reason: FailReason, max: number, ownerName: string): string {
  if (reason === 'guarding-full') return text.full(max);
  if (reason === 'expired') return text.expired(ownerName);
  if (reason === 'invalid') return text.notVigil;
  return vaultFlowCopy.failure(reason);
}

/** Where joining starts: nothing is scanned until the guardian words are backed up. */
export function JoinView(props: JoinViewProps) {
  const { status } = props;
  const busy = status.kind === 'gate' || status.kind === 'checking';
  const full = status.kind === 'error' && status.reason === 'guarding-full';
  const disabled = busy || props.offline || full;
  return (
    <Screen padded title={vaultFlowCopy.pair.guardianTitle} onBack={props.onClose}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        testID="join-body"
      >
        <View style={styles.center}>
          <GuardianMark size="md" mood={status.kind === 'error' ? 'warn' : 'idle'} decorative />
        </View>
        <AppText variant="title-2" accessibilityRole="header" style={styles.centerText}>
          {props.ownerName === undefined
            ? vaultFlowCopy.pair.guardianTitle
            : text.title(props.ownerName)}
        </AppText>
        <AppText color="secondary" style={styles.centerText}>
          {text.body}
        </AppText>
        {props.offline ? (
          <Banner
            variant="info"
            title={vaultFlowCopy.pair.offlineTitle}
            message={vaultFlowCopy.failure('offline')}
          />
        ) : null}
        {status.kind === 'cancelled' ? (
          <Banner
            variant="info"
            title={text.gateTitle}
            message={text.gateCancelled}
            testID="join-cancelled"
          />
        ) : null}
        {status.kind === 'error' ? (
          <Banner
            variant="warning"
            title={text.errorTitle}
            message={errorLine(status.reason, props.max, props.ownerName ?? 'them')}
            testID="join-error"
          />
        ) : null}
        <ProgressLine
          phase={props.phase}
          words={status.kind === 'gate' ? text.gateTitle : text.checking}
          actions={[
            { label: text.tryAgain, onPress: props.onRetry },
            { label: text.enter, onPress: props.onEnter },
          ]}
        />
        <Button
          label={text.scan}
          width="full"
          state={busy ? 'loading' : disabled ? 'disabled' : 'default'}
          {...(full ? { reason: text.full(props.max) } : {})}
          onPress={props.onScan}
          testID="join-scan"
        />
        <Button
          label={text.enter}
          variant="ghost"
          width="full"
          state={disabled ? 'disabled' : 'default'}
          onPress={props.onEnter}
          testID="join-enter"
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'], paddingBottom: theme.space['8'] },
  center: { alignItems: 'center' },
  centerText: { textAlign: 'center' },
});

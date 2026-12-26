import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { ProgressLine } from '../../components/ProgressLine';
import { Sheet } from '../../components/Sheet';
import { Skeleton } from '../../components/Skeleton';
import type { SlowOpPhase } from '../../components/slowOp';
import { copy } from '../../copy/copy';
import { vaultActionCopy } from '../../copy/vaultActions';
import { formatTokenDetail } from '../../money/amount';
import { theme } from '../../theme';
import type { TopUpPlan } from '../service';

const text = vaultActionCopy.topUp;

export type TopUpStatus = 'idle' | 'loading' | 'sending' | 'error' | 'offline' | 'sources-disagree';

export interface TopUpSheetProps {
  visible: boolean;
  /** A guardian account's fee reserve, or the vault itself. */
  target: 'guardian' | 'vault';
  vaultName?: string;
  /** The wallet the money comes from, named so a person with several knows which one pays. */
  payerName?: string | null;
  symbol: string;
  decimals: number;
  plan: TopUpPlan | null;
  status: TopUpStatus;
  phase: SlowOpPhase;
  onTopUp: (value: bigint) => void;
  onReceive: () => void;
  onReturnLeftover: () => void;
  onRetry: () => void;
  onKeepWaiting: () => void;
  onDismiss: () => void;
}

/** The one tap that tops up from this wallet, with a caution above what the core allows. */
export function TopUpSheet(props: TopUpSheetProps) {
  const { plan, status, symbol, decimals, target } = props;
  const title = target === 'guardian' ? text.guardianTitle : text.vaultTitle(props.vaultName ?? '');
  const money = (value: bigint) => formatTokenDetail(value, decimals);
  const noFunds = plan !== null && plan.have === 0n;
  const busy = status === 'sending';

  const body = (() => {
    if (plan === null && (status === 'error' || status === 'offline')) {
      return (
        <AppText variant="callout" accessibilityRole="alert">
          {status === 'offline' ? text.offline : text.error}
        </AppText>
      );
    }
    if (plan === null) {
      return (
        <View testID="topup-loading" style={styles.block}>
          <Skeleton text="callout" ratio={0.9} />
          <Skeleton text="callout" ratio={0.6} />
        </View>
      );
    }
    return (
      <View style={styles.block}>
        {props.payerName === undefined || props.payerName === null ? null : (
          <AppText variant="callout" weight="600" testID="topup-payer">
            {text.from(props.payerName)}
          </AppText>
        )}
        <AppText variant="callout" color="secondary">
          {target === 'guardian'
            ? text.guardianBody(money(plan.have), money(plan.need), symbol)
            : text.vaultBody(money(plan.have), symbol)}
        </AppText>
        {plan.need > plan.cap ? (
          <Banner variant="warning" title="Careful" message={text.overCap} testID="topup-cap" />
        ) : null}
        {noFunds ? (
          <AppText variant="callout" color="secondary">
            {text.noFunds(symbol)}
          </AppText>
        ) : null}
        {status === 'error' || status === 'sources-disagree' ? (
          <AppText variant="callout" style={styles.danger} accessibilityRole="alert">
            {status === 'error' ? text.error : copy.network.sourcesDisagreeBlocked}
          </AppText>
        ) : null}
        {plan.leftover > 0n ? (
          <View style={styles.block}>
            <AppText variant="caption" color="secondary">
              {text.leftoverLink}
            </AppText>
            <Button
              label={text.leftover}
              variant="ghost"
              size="md"
              width="full"
              onPress={props.onReturnLeftover}
            />
          </View>
        ) : null}
        <AppText variant="caption" color="tertiary">
          {text.checkedNote}
        </AppText>
        <ProgressLine
          phase={props.phase}
          words={text.sending}
          stuckWords={vaultActionCopy.topUp.sending}
          actions={[
            { label: text.keepWaiting, onPress: props.onKeepWaiting },
            { label: text.checkLater, onPress: props.onDismiss },
          ]}
        />
      </View>
    );
  })();

  const action = (() => {
    if (plan === null) {
      return status === 'error' || status === 'offline' ? (
        <Button
          label={text.tryAgain}
          variant="primary"
          size="lg"
          width="full"
          onPress={props.onRetry}
        />
      ) : null;
    }
    if (noFunds) {
      return (
        <Button
          label={text.receive}
          variant="primary"
          size="lg"
          width="full"
          onPress={props.onReceive}
        />
      );
    }
    if (status === 'error') {
      return (
        <Button
          label={text.tryAgain}
          variant="primary"
          size="lg"
          width="full"
          onPress={props.onRetry}
        />
      );
    }
    return (
      <Button
        label={text.action(money(plan.need), symbol)}
        variant="primary"
        size="lg"
        width="full"
        state={busy ? 'loading' : status === 'offline' ? 'disabled' : 'default'}
        {...(status === 'offline' ? { reason: text.offline } : {})}
        onPress={() => {
          props.onTopUp(plan.need);
        }}
      />
    );
  })();

  return (
    <Sheet visible={props.visible} title={title} onDismiss={props.onDismiss} actions={action}>
      {body}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  danger: { color: theme.color.status.danger },
  block: { gap: theme.space['3'] },
});

import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { Alert } from '../../alerts/types';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Dialog } from '../../components/Dialog';
import { EmptyState } from '../../components/EmptyState';
import { GuardianMark } from '../../components/GuardianMark';
import { ProgressLine } from '../../components/ProgressLine';
import { RoleChip } from '../../components/RoleChip';
import { SectionHeader } from '../../components/SectionHeader';
import { Skeleton } from '../../components/Skeleton';
import { VaultAlertNotice } from './VaultAlertNotice';
import type { SlowOpPhase } from '../../components/slowOp';
import { displayVaultName } from '../../components/vaultName';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { vaultTabCopy } from '../../copy/vaults';
import { formatTokenDetail } from '../../money/amount';
import { FrameQr } from '../../pairing/FrameQr';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { formatCountdown, formatTimeLeft } from '../../vaults/format';
import type { StopRequest, StopStep } from '../service';
import type {
  FailReason,
  QueuedWithdrawal,
  VaultNetwork,
  VaultSummary,
  VaultsSnapshot,
} from '../types';
import { IosDelayNote } from './IosDelayNote';

const text = vaultTabCopy.detail;

export type GuardingDetailStage =
  { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; vault: VaultSummary };

export type StopProgress =
  | { kind: 'idle' }
  | { kind: 'running'; step: StopStep; phase: SlowOpPhase }
  | { kind: 'failed'; reason?: FailReason };

export type VaultCodeState =
  | { kind: 'hidden' }
  | { kind: 'loading' }
  | { kind: 'ready'; parts: readonly string[] }
  | { kind: 'failed' };

export interface GuardingDetailViewProps {
  stage: GuardingDetailStage;
  network: VaultNetwork;
  gas: VaultsSnapshot['gas'];
  offline: boolean;
  checkedAt: number | null;
  /** Unix seconds. */
  now: number;
  ios: boolean;
  stop: StopProgress;
  code: VaultCodeState;
  onShowCode: () => void;
  onShare: (text: string) => void;
  onRelease: () => void;
  onStop: (target: StopRequest['target']) => void;
  onTopUp: () => void;
  onStopGuarding: () => void;
  /** Stopping guarding, or removing a replaced vault, was tried and did not go through. */
  leaveFailed?: boolean;
  onRemove: () => void;
  onKeepWaiting: () => void;
  onRetry: () => void;
  onBack: () => void;
  /** The open alert about this vault, which its card in the list already shows as changed. */
  alert?: Alert;
  onOpenAlert?: (key: string) => void;
}

const short = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

type Asking = { kind: 'stop'; target: StopRequest['target'] } | { kind: 'leave' } | null;

/** A vault this phone guards: what is waiting to leave it, and the means to stop that. */
export function GuardingDetailView(props: GuardingDetailViewProps) {
  const { stage, now } = props;
  const [asking, setAsking] = useState<Asking>(null);
  const vault = stage.kind === 'ready' ? stage.vault : null;
  const owner = vault === null ? '' : displayVaultName(vault.peerName);
  const running = props.stop.kind === 'running';

  const body = (() => {
    if (stage.kind === 'loading') {
      return (
        <View testID="detail-skeleton" style={styles.block}>
          <Skeleton text="title-2" ratio={0.5} />
          <Skeleton text="callout" ratio={0.8} />
          <Skeleton text="callout" ratio={0.6} />
        </View>
      );
    }
    if (stage.kind === 'error') {
      return (
        <EmptyState
          mood="warn"
          title={text.loadError}
          body=""
          actionLabel={text.tryAgain}
          onAction={props.onRetry}
          testID="detail-error"
        />
      );
    }
    return ready(stage.vault);
  })();

  function ready(current: VaultSummary) {
    const waiting = current.status === 'waiting' && current.queue.length > 0;
    const blocked = running || props.offline;
    const gasShort = props.gas.balance !== null && props.gas.balance < props.gas.perStop;
    const missing =
      props.gas.balance === null ? props.gas.perStop : props.gas.perStop - props.gas.balance;
    const notice = (() => {
      if (current.status === 'waiting-to-join') return text.waitingToJoin(owner);
      if (current.status === 'mismatch') return text.mismatch(owner);
      if (current.status === 'replaced') return text.replaced(owner);
      return null;
    })();

    const row = (entry: QueuedWithdrawal) => (
      <View key={String(entry.nonce)} style={styles.card} testID={`queue-${String(entry.nonce)}`}>
        <View style={styles.cardTop}>
          <View style={styles.cardMain}>
            <AppText variant="headline">
              {`${formatTokenDetail(entry.value, props.network.decimals)} ${props.network.symbol}`}
            </AppText>
            <AppText variant="callout" color="secondary">
              {short(entry.to)}
            </AppText>
          </View>
          <AppText variant="callout" style={styles.tabular}>
            {text.ready(formatTimeLeft(Math.max(0, entry.readyAt - now)))}
          </AppText>
        </View>
        <Button
          label={text.stop}
          variant="destructive"
          state={blocked ? 'disabled' : 'default'}
          onPress={() => {
            setAsking({ kind: 'stop', target: { nonce: entry.nonce } });
          }}
        />
      </View>
    );

    return (
      <View style={styles.block}>
        <View style={styles.hero}>
          <GuardianMark
            mood={waiting ? 'warn' : current.status === 'quiet' ? 'happy' : 'idle'}
            size="md"
            decorative
          />
          <AppText variant="title-2" accessibilityRole="header">
            {waiting ? text.heroWaiting : text.heroQuiet}
          </AppText>
        </View>

        {props.alert === undefined || props.onOpenAlert === undefined ? null : (
          <VaultAlertNotice alert={props.alert} onOpen={props.onOpenAlert} guarding />
        )}
        {notice === null ? null : (
          <Banner
            variant={current.status === 'waiting-to-join' ? 'info' : 'warning'}
            title={notice}
            message=""
            {...(current.status === 'replaced'
              ? { actionLabel: text.remove, onAction: props.onRemove }
              : {})}
            testID="detail-notice"
          />
        )}
        {props.offline && props.checkedAt !== null ? (
          <AppText variant="callout" color="secondary">
            {text.offline(
              now - props.checkedAt < 60
                ? 'just now'
                : `${formatCountdown(now - props.checkedAt)} ago`,
            )}
          </AppText>
        ) : null}

        <SectionHeader title={text.queueTitle} />
        {current.queue.length === 0 ? (
          <View style={styles.block}>
            <AppText variant="headline">{text.queueEmptyTitle}</AppText>
            <AppText variant="callout" color="secondary">
              {text.queueEmptyBody(owner)}
            </AppText>
          </View>
        ) : (
          current.queue.map(row)
        )}
        {current.queue.length >= 2 ? (
          <Button
            label={text.stopAll}
            variant="destructive"
            state={blocked ? 'disabled' : 'default'}
            onPress={() => {
              setAsking({ kind: 'stop', target: 'all' });
            }}
          />
        ) : null}

        {props.stop.kind === 'running' ? (
          <ProgressLine
            phase={props.stop.phase}
            words={text.stoppingSteps[props.stop.step]}
            stuckWords={text.stuck}
            actions={[
              { label: text.keepWaiting, onPress: props.onKeepWaiting },
              { label: text.tryAgain, onPress: props.onRetry },
            ]}
          />
        ) : null}
        {props.stop.kind === 'failed' ? (
          <AppText variant="callout" accessibilityRole="alert">
            {props.stop.reason === 'sources-disagree'
              ? vaultFlowCopy.failure(props.stop.reason)
              : text.stopFailed}
          </AppText>
        ) : null}

        <View style={styles.gas}>
          <AppText variant="callout" color="secondary">
            {gasShort
              ? text.gasLow(
                  formatTokenDetail(missing, props.network.decimals),
                  props.network.symbol,
                )
              : text.gas}
          </AppText>
          {gasShort ? (
            <Button
              label={text.topUp}
              variant="secondary"
              size="sm"
              width="auto"
              onPress={props.onTopUp}
            />
          ) : null}
        </View>

        <SectionHeader title={text.detailsTitle} />
        <View style={styles.details}>
          <Detail label={text.owner} value={owner} />
          <Detail label={text.network} value={props.network.name} />
          <Detail label={text.wait} value={`${String(current.delayHours)} hours`} />
        </View>
        {props.code.kind === 'ready' ? (
          <View style={styles.qr}>
            <FrameQr parts={props.code.parts} onShare={props.onShare} testID="vault-code" />
          </View>
        ) : (
          <>
            <Button
              label={text.showVaultCode}
              variant="secondary"
              width="full"
              state={props.code.kind === 'loading' ? 'loading' : 'default'}
              onPress={props.onShowCode}
              testID="vault-code-show"
            />
            {props.code.kind === 'failed' ? (
              <AppText variant="callout" accessibilityRole="alert">
                {text.vaultCodeFailed}
              </AppText>
            ) : null}
          </>
        )}
        <Button
          label={text.releaseWithdrawal}
          variant="secondary"
          width="full"
          onPress={props.onRelease}
          testID="release-open"
        />

        <Button
          label={text.stopGuarding}
          variant="destructive"
          onPress={() => {
            setAsking({ kind: 'leave' });
          }}
        />
        {props.leaveFailed === true ? (
          <AppText variant="callout" accessibilityRole="alert">
            {text.leaveFailed}
          </AppText>
        ) : null}
        {props.ios ? <IosDelayNote /> : null}
      </View>
    );
  }

  const dialog = (() => {
    if (asking === null) return null;
    if (asking.kind === 'leave') {
      return (
        <Dialog
          visible
          variant="destructive"
          title={text.leaveTitle(vault === null ? '' : displayVaultName(vault.name))}
          body={text.leaveBody(owner)}
          confirm={{
            label: text.leaveConfirm,
            onPress: () => {
              setAsking(null);
              props.onStopGuarding();
            },
          }}
          cancel={{
            label: text.leaveCancel,
            onPress: () => {
              setAsking(null);
            },
          }}
        />
      );
    }
    const target = asking.target;
    return (
      <Dialog
        visible
        variant="hold"
        verb={text.holdVerb}
        title={target === 'all' ? text.stopAll : text.stop}
        confirm={{
          label: target === 'all' ? text.stopAll : text.stop,
          onPress: () => {
            setAsking(null);
            props.onStop(target);
          },
        }}
        cancel={{
          label: text.leaveCancel,
          onPress: () => {
            setAsking(null);
          },
        }}
      />
    );
  })();

  return (
    <Screen
      title={vault === null ? '' : displayVaultName(vault.name)}
      onBack={props.onBack}
      trailing={vault === null ? null : <RoleChip role="guardian" />}
    >
      <ScreenScroll>{body}</ScreenScroll>
      {dialog}
    </Screen>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail} accessible accessibilityLabel={`${label}, ${value}`}>
      <AppText variant="callout" color="secondary">
        {label}
      </AppText>
      <AppText variant="callout" style={styles.value}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: theme.space['3'], paddingTop: theme.space['2'] },
  hero: { alignItems: 'center', gap: theme.space['2'] },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.md,
    gap: theme.space['3'],
    padding: theme.space['4'],
  },
  cardTop: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  cardMain: { flex: 1, gap: theme.space['0.5'] },
  tabular: { fontVariant: ['tabular-nums'] },
  gas: { gap: theme.space['2'] },
  details: { gap: theme.space['2'] },
  detail: { flexDirection: 'row', gap: theme.space['3'], justifyContent: 'space-between' },
  value: { flexShrink: 1, textAlign: 'right' },
  qr: { alignItems: 'center' },
});

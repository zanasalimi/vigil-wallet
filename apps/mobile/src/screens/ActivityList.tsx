import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { ProgressLine } from '../components/ProgressLine';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { Skeleton } from '../components/Skeleton';
import { TxIcon, type TxStatus } from '../components/TxIcon';
import { useSlowOp } from '../components/useSlowOp';
import type { BadgeVariant } from '../components/Badge';
import { componentCopy } from '../copy/components';
import { activityCopy } from '../copy/activity';
import type { Activity } from '../history/useActivity';
import type { HistoryEntry } from '../history/build';
import { entrySubtitle, entryTitle, pendingSeconds } from '../history/rows';
import { chainById, nativeInfo } from '../chains/chains';
import { formatTokenDetail, formatTokenList, minus } from '../money/amount';
import type { ApprovalEvent } from '../store/persona';
import { theme } from '../theme';
import type { WalletAccount } from '../wallet/services';
import { PendingCard } from './PendingCard';
import { isApproval } from '../history/build';

export interface ActivityListProps {
  activity: Activity;
  nowMs: number;
  onOpen: (entry: HistoryEntry) => void;
  onRetry: () => void;
  /** With an account, a pending transfer that can still be replaced shows Speed up and Cancel. */
  account?: WalletAccount;
  /** Cached rows stay readable offline; the actions that need the network rest. */
  offline?: boolean;
  /** The dollar value shown under a row's amount, when there is a price to trust. */
  fiatOf?: (entry: HistoryEntry) => string | null;
}

export const statusText: Readonly<Record<HistoryEntry['status'], string>> = {
  pending: activityCopy.status.pending,
  confirmed: activityCopy.status.confirmed,
  failed: activityCopy.status.failed,
  replaced: activityCopy.status.replaced,
  cancelled: activityCopy.status.cancelled,
  'not-sent': activityCopy.status.notSent,
};

const statusBadge: Readonly<Record<HistoryEntry['status'], BadgeVariant>> = {
  pending: 'warning',
  confirmed: 'safe',
  failed: 'danger',
  replaced: 'neutral',
  cancelled: 'neutral',
  'not-sent': 'neutral',
};

export const txStatus: Readonly<Record<HistoryEntry['status'], TxStatus>> = {
  pending: 'pending',
  confirmed: 'confirmed',
  failed: 'failed',
  replaced: 'stopped',
  cancelled: 'stopped',
  'not-sent': 'stopped',
};

export interface ActivityRowProps {
  entry: HistoryEntry;
  /** Whole seconds pending, 0 for any other status, so settled rows never re-render with the clock. */
  pendingSeconds: number;
  replaceable: boolean;
  offline: boolean;
  /** The clock the row's day is named against. */
  nowMs: number;
  fiat?: string | null;
  onOpen: (entry: HistoryEntry) => void;
  /** With an account, a pending transfer that can still be replaced shows Speed up and Cancel in place. */
  account?: WalletAccount;
  /** A replacement was sent; the list should read the chain again. */
  onReplaced?: () => void;
}

/** What the transaction cost the sender, in the network's own coin. */
export function feeText(entry: HistoryEntry): string {
  const symbol = nativeInfo(chainById(entry.chainId)).symbol;
  return `${formatTokenDetail(entry.feePaid ?? 0n, 18)} ${symbol}`;
}

/** The two right-hand lines of an approval an app asked for, as the design words them. */
function approvalValue(
  entry: HistoryEntry,
  event: ApprovalEvent,
): { value: string; subValue: string } {
  if (event.outcome === 'blocked') {
    return {
      value: `0 ${nativeInfo(chainById(entry.chainId)).symbol}`,
      subValue: activityCopy.approval.noGas,
    };
  }
  const symbol = event.symbol ?? '';
  return {
    value: event.limited
      ? `${formatTokenList(event.amount, event.decimals ?? 0)} ${symbol}`.trim()
      : symbol,
    subValue: event.limited ? activityCopy.approval.limited : activityCopy.approval.unlimited,
  };
}

export const ActivityRow = memo(function ActivityRow({
  entry,
  pendingSeconds: seconds,
  replaceable,
  offline,
  nowMs,
  fiat = null,
  onOpen,
  account,
  onReplaced,
}: ActivityRowProps) {
  const sign = entry.direction === 'sent' ? minus : '+';
  const actions = replaceable && account !== undefined && onReplaced !== undefined;
  const approval = isApproval(entry);
  const blocked = entry.event?.outcome === 'blocked';
  if (actions) {
    return (
      <PendingCard
        entry={entry}
        seconds={seconds}
        offline={offline}
        account={account}
        onOpen={onOpen}
        onSent={onReplaced}
      />
    );
  }
  return (
    <View>
      <Row
        variant="transaction"
        title={entryTitle(entry)}
        subtitle={entrySubtitle(entry, seconds, nowMs)}
        leading={
          <TxIcon
            direction={
              entry.event !== undefined ? 'approval' : approval ? 'revoke' : entry.direction
            }
            status={blocked ? 'failed' : txStatus[entry.status]}
          />
        }
        {...(entry.event !== undefined
          ? approvalValue(entry, entry.event)
          : approval
            ? {
                value: entry.symbol,
                ...(entry.feePaid === null
                  ? {}
                  : { subValue: activityCopy.feeLine(feeText(entry)) }),
              }
            : {
                value: `${sign}${formatTokenList(entry.amount, entry.decimals)} ${entry.symbol}`,
                ...(fiat === null ? {} : { subValue: fiat }),
              })}
        {...(entry.status === 'confirmed' || blocked
          ? { spokenContext: blocked ? activityCopy.approval.blocked : statusText.confirmed }
          : { badge: { label: statusText[entry.status], variant: statusBadge[entry.status] } })}
        valueTone={
          entry.status === 'failed'
            ? 'danger'
            : entry.direction === 'received'
              ? 'positive'
              : 'default'
        }
        onPress={() => {
          onOpen(entry);
        }}
        testID={`activity-${entry.id}`}
      />
    </View>
  );
});

export function ActivityHeader({ label }: { label: string }) {
  return <SectionHeader title={label} />;
}

/** The skeleton rows with the shared wait: words after 2 s, Try again after 10 s. */
export function ActivityLoading({ onRetry }: { onRetry: () => void }) {
  const phase = useSlowOp({ running: true });
  return (
    <View>
      <View
        style={styles.skeletons}
        accessible
        accessibilityState={{ busy: true }}
        accessibilityLabel={activityCopy.loading}
        testID="activity-loading"
      >
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} width="100%" height={theme.size['row-min']} radius="md" />
        ))}
      </View>
      <ProgressLine
        phase={phase}
        words={activityCopy.loading}
        actions={[{ label: componentCopy.slowOp.tryAgain, onPress: onRetry }]}
      />
    </View>
  );
}

export function ActivityError({ onRetry }: { onRetry: () => void }) {
  return (
    <EmptyState
      mood="warn"
      title={activityCopy.error}
      body=""
      actionLabel={componentCopy.slowOp.tryAgain}
      onAction={onRetry}
      testID="activity-error"
    />
  );
}

export function ActivityEmpty() {
  return <EmptyState mood="sleep" title={activityCopy.empty} body="" testID="activity-empty" />;
}

export function ActivityPartial({ networks }: { networks: readonly string[] }) {
  return (
    <>
      {networks.map((name) => (
        <AppText key={name} variant="footnote" color="secondary" style={styles.partial}>
          {activityCopy.partial(name)}
        </AppText>
      ))}
    </>
  );
}

/**
 * The newest-first list on Home. It has no day headings, as in the kit, so each row names its day.
 * The Activity screen groups the same rows by day and virtualises them.
 */
export function ActivityList({
  activity,
  nowMs,
  onOpen,
  onRetry,
  account,
  offline = false,
  fiatOf,
}: ActivityListProps) {
  if (activity.status === 'loading') return <ActivityLoading onRetry={onRetry} />;
  if (activity.status === 'error' && !offline) return <ActivityError onRetry={onRetry} />;
  if (activity.entries.length === 0) return <ActivityEmpty />;
  return (
    <View>
      <ActivityPartial networks={activity.failedChains} />
      {activity.entries.map((entry) => (
        <ActivityRow
          key={entry.id}
          entry={entry}
          pendingSeconds={pendingSeconds(entry, nowMs)}
          replaceable={entry.status === 'pending' && activity.isReplaceable(entry.hash)}
          offline={offline}
          nowMs={nowMs}
          fiat={fiatOf?.(entry) ?? null}
          onOpen={onOpen}
          {...(account === undefined ? {} : { account, onReplaced: onRetry })}
        />
      ))}
      {activity.canLoadOlder ? (
        <View style={styles.older}>
          <Button
            variant="secondary"
            size="md"
            label={activityCopy.loadOlder}
            onPress={() => {
              void activity.loadOlder();
            }}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  skeletons: { gap: theme.space['3'], paddingVertical: theme.space['4'] },
  partial: { paddingVertical: theme.space['2'] },
  older: { paddingVertical: theme.space['4'] },
});

import { memo, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Chip } from '../components/Chip';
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
import type { HistoryEntry, HistoryFilter } from '../history/build';
import type { ActivityItem } from '../history/rows';
import { entrySubtitle, entryTitle, flattenActivity, pendingSeconds } from '../history/rows';
import { chainById, nativeInfo } from '../chains/chains';
import { formatFeeCeiling, formatTokenList, minus } from '../money/amount';
import type { ApprovalEvent } from '../store/persona';
import { theme } from '../theme';
import type { WalletAccount } from '../wallet/services';
import { PendingCard } from './PendingCard';
import { isApproval } from '../history/build';
import { joinNames } from '../vaultbook/names';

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
  /** The fee of a settled transaction in dollars, for the line under an approval's token. */
  feeFiatOf?: (entry: HistoryEntry) => string | null;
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
  /** The fee in dollars. Without a price the fee is shown in the network's coin. */
  feeFiat?: string | null;
  onOpen: (entry: HistoryEntry) => void;
  /** With an account, a pending transfer that can still be replaced shows Speed up and Cancel in place. */
  account?: WalletAccount;
  /** A replacement was sent; the list should read the chain again. */
  onReplaced?: () => void;
}

/** What the transaction cost the sender, in the network's own coin. */
export function feeText(entry: HistoryEntry): string {
  const symbol = nativeInfo(chainById(entry.chainId)).symbol;
  return `${formatFeeCeiling(entry.feePaid ?? 0n, 18)} ${symbol}`;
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
  feeFiat = null,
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
                  : { subValue: activityCopy.feeLine(feeFiat ?? feeText(entry)) }),
              }
            : amountValue(entry, sign, fiat))}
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

// Past this the wait is an error, so a feed that never answers does not sit on skeletons for a minute.
const loadingGiveUpMs = 20_000;

/** The skeleton rows with the shared wait: words after 2 s, Try again after 10 s, an error after 20 s. */
export function ActivityLoading({ onRetry }: { onRetry: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: true, timeoutMs: loadingGiveUpMs, attempt });
  const retry = () => {
    setAttempt((value) => value + 1);
    onRetry();
  };
  if (phase === 'timeout') return <ActivityError onRetry={retry} />;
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
          <View key={key} style={styles.skeletonRow} testID="activity-skeleton-row">
            <Skeleton
              width={theme.size['avatar-token']}
              height={theme.size['avatar-token']}
              radius="full"
            />
            <View style={styles.skeletonLines}>
              <Skeleton text="row-title" ratio={0.5} />
              <Skeleton text="footnote" ratio={0.3} />
            </View>
          </View>
        ))}
      </View>
      <ProgressLine
        phase={phase}
        align="stacked"
        words={activityCopy.loading}
        actions={[{ label: componentCopy.slowOp.tryAgain, onPress: retry }]}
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

export function ActivityEmpty({
  title = activityCopy.empty,
  body = '',
}: {
  title?: string;
  body?: string;
}) {
  return <EmptyState mood="sleep" title={title} body={body} testID="activity-empty" />;
}

export function ActivityPartial({ networks }: { networks: readonly string[] }) {
  if (networks.length === 0) return null;
  return (
    <AppText variant="footnote" color="secondary" style={styles.partial}>
      {activityCopy.partial(joinNames(networks))}
    </AppText>
  );
}

export const activityFilters: readonly HistoryFilter[] = ['all', 'sent', 'received', 'approvals'];

/** The kit's All, Sent, Received and Approvals chips, shared by Home and the Activity screen. */
export function ActivityFilters({
  value,
  onChange,
}: {
  value: HistoryFilter;
  onChange: (next: HistoryFilter) => void;
}) {
  return (
    <View
      style={styles.filters}
      accessibilityRole="radiogroup"
      accessibilityLabel={activityCopy.filterLabel}
    >
      {activityFilters.map((key) => (
        <Chip
          key={key}
          label={activityCopy.filters[key]}
          selected={value === key}
          onPress={() => {
            onChange(key);
          }}
          testID={`history-filter-${key}`}
        />
      ))}
    </View>
  );
}

const isEntry = (item: ActivityItem): item is Extract<ActivityItem, { kind: 'entry' }> =>
  item.kind === 'entry';

/**
 * The newest-first rows of Home's Activity tab, as the kit draws it: no chips and no day
 * headings, because each row names its own day. Filters and older transactions are on the
 * Activity screen.
 */
export function ActivityList({
  activity,
  nowMs,
  onOpen,
  onRetry,
  account,
  offline = false,
  fiatOf,
  feeFiatOf,
}: ActivityListProps) {
  const items = useMemo(
    () => flattenActivity(activity.entries, nowMs, activity.isReplaceable).filter(isEntry),
    [activity.entries, activity.isReplaceable, nowMs],
  );
  if (activity.status === 'loading') return <ActivityLoading onRetry={onRetry} />;
  if (activity.status === 'error' && !offline) return <ActivityError onRetry={onRetry} />;
  if (activity.entries.length === 0) {
    return (
      <ActivityEmpty title={activityCopy.homeEmpty.title} body={activityCopy.homeEmpty.body} />
    );
  }
  return (
    <View>
      <ActivityPartial networks={activity.failedChains} />
      {items.map((item) => (
        <ActivityRow
          key={item.key}
          entry={item.entry}
          pendingSeconds={pendingSeconds(item.entry, nowMs)}
          replaceable={item.replaceable}
          offline={offline}
          nowMs={nowMs}
          fiat={fiatOf?.(item.entry) ?? null}
          feeFiat={feeFiatOf?.(item.entry) ?? null}
          onOpen={onOpen}
          {...(account === undefined ? {} : { account, onReplaced: onRetry })}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  skeletonRow: { flexDirection: 'row', alignItems: 'center', gap: theme.space['3'] },
  skeletonLines: { flex: 1, gap: theme.space['1'] },
  skeletons: { gap: theme.space['3'], paddingVertical: theme.space['4'] },
  partial: { paddingVertical: theme.space['2'], textAlign: 'center' },
  filters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space['2'],
    paddingBottom: theme.space['2'],
  },
});

/**
 * A token that never named itself has no short symbol, so its words go on the line under a bare
 * amount instead of wrapping the amount across the column.
 */
function amountValue(
  entry: HistoryEntry,
  sign: string,
  fiat: string | null,
): { value: string; subValue?: string } {
  const amount = `${sign}${formatTokenList(entry.amount, entry.decimals)}`;
  if (entry.symbol === activityCopy.unknownToken) {
    return { value: amount, subValue: fiat ?? entry.symbol };
  }
  return { value: `${amount} ${entry.symbol}`, ...(fiat === null ? {} : { subValue: fiat }) };
}

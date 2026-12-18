import { memo } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Icon } from '../components/Icon';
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
import { counterpartyLabel, entrySubtitle, entryTitle, pendingSeconds } from '../history/rows';
import { chainById, nativeInfo } from '../chains/chains';
import { formatTokenDetail, formatTokenList, minus } from '../money/amount';
import { theme } from '../theme';
import { isApproval } from '../history/build';

export interface ActivityListProps {
  activity: Activity;
  nowMs: number;
  onOpen: (entry: HistoryEntry) => void;
  onRetry: () => void;
  /** With both handlers, a pending transfer that can still be replaced shows Speed up and Cancel. */
  onSpeedUp?: (entry: HistoryEntry) => void;
  onCancel?: (entry: HistoryEntry) => void;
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
  onSpeedUp?: (entry: HistoryEntry) => void;
  onCancel?: (entry: HistoryEntry) => void;
}

/** What the transaction cost the sender, in the network's own coin. */
export function feeText(entry: HistoryEntry): string {
  const symbol = nativeInfo(chainById(entry.chainId)).symbol;
  return `${formatTokenDetail(entry.feePaid ?? 0n, 18)} ${symbol}`;
}

interface PendingCardProps {
  entry: HistoryEntry;
  seconds: number;
  disabled: boolean;
  onOpen: (entry: HistoryEntry) => void;
  onSpeedUp: (entry: HistoryEntry) => void;
  onCancel: (entry: HistoryEntry) => void;
}

/** A send still waiting on the chain, with the two ways to move it along under its own words. */
function PendingCard({ entry, seconds, disabled, onOpen, onSpeedUp, onCancel }: PendingCardProps) {
  const state = disabled ? 'disabled' : 'default';
  const who = counterpartyLabel(entry);
  const title = isApproval(entry)
    ? activityCopy.revoking(who)
    : activityCopy.sendingTo(
        `${formatTokenList(entry.amount, entry.decimals)} ${entry.symbol}`,
        who,
      );
  return (
    <View style={styles.card} testID={`pending-card-${entry.id}`}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${activityCopy.pendingFor(seconds)}`}
        onPress={() => {
          onOpen(entry);
        }}
        style={styles.cardHead}
        testID={`activity-${entry.id}`}
      >
        <TxIcon direction="sent" status="pending" />
        <View style={styles.cardText}>
          <AppText variant="row-title" numberOfLines={1}>
            {title}
          </AppText>
          <AppText variant="sub" style={styles.pendingLine}>
            {activityCopy.pendingFor(seconds)}
          </AppText>
        </View>
      </Pressable>
      <View style={styles.buttons}>
        <Button
          variant="secondary"
          size="md"
          width="fill"
          state={state}
          icon={<Icon name="flash" size={theme.size['icon-sm']} color={theme.color.text.primary} />}
          label={activityCopy.speedUp}
          onPress={() => {
            onSpeedUp(entry);
          }}
          testID={`speed-up-${entry.id}`}
        />
        <Button
          variant="destructive-soft"
          size="md"
          width="fill"
          state={state}
          label={activityCopy.cancel}
          onPress={() => {
            onCancel(entry);
          }}
          testID={`cancel-${entry.id}`}
        />
      </View>
      {disabled ? (
        <AppText variant="footnote" color="secondary" testID={`needs-connection-${entry.id}`}>
          {activityCopy.needsConnection}
        </AppText>
      ) : null}
    </View>
  );
}

export const ActivityRow = memo(function ActivityRow({
  entry,
  pendingSeconds: seconds,
  replaceable,
  offline,
  nowMs,
  fiat = null,
  onOpen,
  onSpeedUp,
  onCancel,
}: ActivityRowProps) {
  const sign = entry.direction === 'sent' ? minus : '+';
  const actions = replaceable && onSpeedUp !== undefined && onCancel !== undefined;
  const approval = isApproval(entry);
  if (actions) {
    return (
      <PendingCard
        entry={entry}
        seconds={seconds}
        disabled={offline}
        onOpen={onOpen}
        onSpeedUp={onSpeedUp}
        onCancel={onCancel}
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
            direction={approval ? 'revoke' : entry.direction}
            status={txStatus[entry.status]}
          />
        }
        {...(approval
          ? {
              value: entry.symbol,
              ...(entry.feePaid === null ? {} : { subValue: activityCopy.feeLine(feeText(entry)) }),
            }
          : {
              value: `${sign}${formatTokenList(entry.amount, entry.decimals)} ${entry.symbol}`,
              ...(fiat === null ? {} : { subValue: fiat }),
            })}
        {...(entry.status === 'confirmed'
          ? { spokenContext: statusText.confirmed }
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
  onSpeedUp,
  onCancel,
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
          {...(onSpeedUp === undefined ? {} : { onSpeedUp })}
          {...(onCancel === undefined ? {} : { onCancel })}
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
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    gap: theme.space['3'],
    marginBottom: theme.space['2'],
    padding: theme.space['3'],
  },
  cardHead: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  cardText: { flex: 1 },
  pendingLine: { color: theme.color.status.warning },
  buttons: { flexDirection: 'row', gap: theme.space['2'] },
});

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';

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
import { entrySubtitle, entryTitle, pendingSeconds } from '../history/rows';
import { formatTokenList, minus } from '../money/amount';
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

const statusText: Readonly<Record<HistoryEntry['status'], string>> = {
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

const txStatus: Readonly<Record<HistoryEntry['status'], TxStatus>> = {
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
  /** Set by a list without day headings, so each row names its own day. */
  dayNowMs?: number;
  fiat?: string | null;
  onOpen: (entry: HistoryEntry) => void;
  onSpeedUp?: (entry: HistoryEntry) => void;
  onCancel?: (entry: HistoryEntry) => void;
}

export const ActivityRow = memo(function ActivityRow({
  entry,
  pendingSeconds: seconds,
  replaceable,
  offline,
  dayNowMs,
  fiat = null,
  onOpen,
  onSpeedUp,
  onCancel,
}: ActivityRowProps) {
  const sign = entry.direction === 'sent' ? minus : '+';
  const actions = replaceable && onSpeedUp !== undefined && onCancel !== undefined;
  const state = offline ? 'disabled' : 'default';
  return (
    <View>
      <Row
        variant="transaction"
        title={entryTitle(entry)}
        subtitle={entrySubtitle(entry, seconds, dayNowMs)}
        leading={<TxIcon direction={entry.direction} status={txStatus[entry.status]} />}
        {...(isApproval(entry)
          ? {}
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
      {actions ? (
        <View style={styles.actions}>
          <View style={styles.buttons}>
            <Button
              variant="secondary"
              size="md"
              width="fill"
              state={state}
              icon={
                <Icon name="flash" size={theme.size['icon-sm']} color={theme.color.text.primary} />
              }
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
          {offline ? (
            <AppText variant="footnote" color="secondary" testID={`needs-connection-${entry.id}`}>
              {activityCopy.needsConnection}
            </AppText>
          ) : null}
        </View>
      ) : null}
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
  return (
    <EmptyState
      mood="sleep"
      title={activityCopy.empty.title}
      body={activityCopy.empty.body}
      testID="activity-empty"
    />
  );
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
          dayNowMs={nowMs}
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
  actions: {
    gap: theme.space['1'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['3'],
  },
  buttons: { flexDirection: 'row', gap: theme.space['2'] },
});

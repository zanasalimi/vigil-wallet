import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { Row } from '../components/Row';
import { Skeleton } from '../components/Skeleton';
import { TokenAvatar } from '../components/TokenAvatar';
import { copy } from '../copy/copy';
import { chainById } from '../chains/chains';
import type { Activity } from '../history/useActivity';
import type { HistoryEntry } from '../history/build';
import { formatTokenList, minus } from '../money/amount';
import { theme } from '../theme';
import { formatClock, groupByDay } from '../time/time';

export interface ActivityListProps {
  activity: Activity;
  nowMs: number;
  onOpen: (entry: HistoryEntry) => void;
  onRetry: () => void;
}

const statusText: Readonly<Record<HistoryEntry['status'], string>> = {
  pending: copy.history.status.pending,
  confirmed: copy.history.status.confirmed,
  failed: copy.history.status.failed,
  replaced: copy.history.status.replaced,
  cancelled: copy.history.status.cancelled,
  'not-sent': copy.history.status.notSent,
};

function who(entry: HistoryEntry): string {
  if (entry.counterpartyName !== null) return entry.counterpartyName;
  return `${entry.counterparty.slice(0, 6)}…${entry.counterparty.slice(-4)}`;
}

function describe(entry: HistoryEntry, chainName: string): { title: string; subtitle: string } {
  const verb = entry.direction === 'sent' ? 'Sent' : 'Received';
  const preposition = entry.direction === 'sent' ? 'to' : 'from';
  const status = entry.status === 'confirmed' ? '' : `${statusText[entry.status]} \u00b7 `;
  return {
    title: `${verb} ${entry.symbol} ${preposition} ${who(entry)}`,
    subtitle: `${status}${chainName} \u00b7 ${formatClock(entry.atMs)}`,
  };
}

export function ActivityList({ activity, nowMs, onOpen, onRetry }: ActivityListProps) {
  if (activity.status === 'loading') {
    return (
      <View style={styles.skeletons} accessibilityLabel={copy.common.loading}>
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} width="100%" height={theme.size['row-min']} radius="md" />
        ))}
      </View>
    );
  }
  if (activity.status === 'error') {
    return (
      <EmptyState
        icon="warning"
        title={copy.history.partial(activity.failedChains.join(', '))}
        body=""
        actionLabel={copy.common.retry}
        onAction={onRetry}
        testID="activity-error"
      />
    );
  }
  if (activity.entries.length === 0) {
    return (
      <EmptyState
        title={copy.history.emptyTitle}
        body={copy.history.emptyBody}
        testID="activity-empty"
      />
    );
  }
  return (
    <View>
      {activity.failedChains.map((name) => (
        <AppText key={name} variant="footnote" color="secondary" style={styles.partial}>
          {copy.history.partial(name)}
        </AppText>
      ))}
      {groupByDay(activity.entries, nowMs).map((group) => (
        <View key={group.label}>
          <AppText
            variant="footnote"
            color="secondary"
            accessibilityRole="header"
            style={styles.day}
          >
            {group.label}
          </AppText>
          {group.items.map((entry) => {
            const text = describe(entry, chainById(entry.chainId).name);
            const sign = entry.direction === 'sent' ? minus : '+';
            return (
              <Row
                key={entry.id}
                variant="transaction"
                title={text.title}
                subtitle={text.subtitle}
                leading={<TokenAvatar symbol={entry.symbol} />}
                value={`${sign}${formatTokenList(entry.amount, entry.decimals)} ${entry.symbol}`}
                valueTone={entry.status === 'failed' ? 'danger' : 'default'}
                onPress={() => {
                  onOpen(entry);
                }}
                testID={`activity-${entry.id}`}
              />
            );
          })}
        </View>
      ))}
      {activity.canLoadOlder ? (
        <View style={styles.older}>
          <Button
            variant="secondary"
            size="md"
            label={copy.history.loadOlder}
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
  day: { paddingTop: theme.space['4'], paddingBottom: theme.space['2'] },
  older: { paddingVertical: theme.space['4'] },
});

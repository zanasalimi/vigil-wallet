import { memo } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { EmptyState } from '../components/EmptyState';
import { Row } from '../components/Row';
import { TxIcon } from '../components/TxIcon';
import { activityCopy } from '../copy/activity';
import { alertsCopy } from '../copy/alerts';
import { isApproval, type HistoryEntry } from '../history/build';
import { counterpartyLabel, entryTitle } from '../history/rows';
import { useEntryFiat } from '../history/useEntryFiat';
import { formatTokenList, minus } from '../money/amount';
import { shortAge, withAge } from './age';
import { segmentEnter } from './enter';

/** How many recent transactions the alert center lists; the full list is Activity. */
export const recentActivityCount = 6;

interface RowProps {
  entry: HistoryEntry;
  nowMs: number;
  fiat: string | null;
  onOpen: (entry: HistoryEntry) => void;
}

const ActivityLine = memo(function ActivityLine({ entry, nowMs, fiat, onOpen }: RowProps) {
  const approval = isApproval(entry);
  const amount = `${formatTokenList(entry.amount, entry.decimals)} ${entry.symbol}`;
  const who = counterpartyLabel(entry);
  const title = approval
    ? entryTitle(entry)
    : entry.direction === 'sent'
      ? alertsCopy.activityRow.sent(amount)
      : alertsCopy.activityRow.received(amount);
  const line = approval
    ? who
    : entry.direction === 'sent'
      ? activityCopy.to(who)
      : activityCopy.from(who);
  return (
    <Animated.View entering={segmentEnter}>
      <Row
        variant="transaction"
        title={title}
        subtitle={withAge(line, shortAge(entry.atMs, nowMs))}
        leading={
          <TxIcon
            direction={approval ? 'revoke' : entry.direction}
            status={entry.status === 'confirmed' ? 'confirmed' : 'stopped'}
          />
        }
        {...(approval
          ? { value: entry.symbol }
          : {
              value: `${entry.direction === 'sent' ? minus : '+'}${amount}`,
              ...(fiat === null ? {} : { subValue: fiat }),
            })}
        valueTone={entry.direction === 'received' ? 'positive' : 'default'}
        onPress={() => {
          onOpen(entry);
        }}
        testID={`alert-activity-${entry.id}`}
      />
    </Animated.View>
  );
});

export interface AlertActivityProps {
  entries: readonly HistoryEntry[];
  nowMs: number;
  /** The Activity segment says so when there is nothing; the All segment stays quiet. */
  showEmpty: boolean;
  onOpen: (entry: HistoryEntry) => void;
}

/** The newest transactions under the alerts. */
export function AlertActivity({ entries: all, nowMs, showEmpty, onOpen }: AlertActivityProps) {
  const fiatOf = useEntryFiat();
  const entries = all.slice(0, recentActivityCount);
  if (entries.length === 0) {
    return showEmpty ? (
      <EmptyState mood="sleep" title={activityCopy.empty} body="" testID="alerts-activity-empty" />
    ) : null;
  }
  return (
    <View testID="alerts-activity">
      {entries.map((entry) => (
        <ActivityLine
          key={entry.id}
          entry={entry}
          nowMs={nowMs}
          fiat={fiatOf(entry)}
          onOpen={onOpen}
        />
      ))}
    </View>
  );
}

import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { Row } from '../components/Row';
import { activityCopy } from '../copy/activity';
import { filterEntries, type HistoryEntry, type HistoryFilter } from '../history/build';
import { flattenActivity, pendingSeconds, type ActivityItem } from '../history/rows';
import { SpeedUpSheet } from '../history/SpeedUpSheet';
import { useActivity } from '../history/useActivity';
import { useEntryFiat } from '../history/useEntryFiat';
import type { ReplaceKind } from '../send/replace';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import {
  ActivityEmpty,
  ActivityError,
  ActivityHeader,
  ActivityLoading,
  ActivityPartial,
  ActivityRow,
} from './ActivityList';
import { ActivityDetailSheet } from './ActivityDetailSheet';
import { Screen } from './Screen';
import { ScreenList } from './ScreenList';

export interface HistoryScreenProps {
  account: WalletAccount;
  onBack: () => void;
}

const filters: readonly HistoryFilter[] = ['all', 'sent', 'received', 'approvals'];

interface Replacing {
  entry: HistoryEntry;
  kind: ReplaceKind;
}

export function HistoryScreen({ account, onBack }: HistoryScreenProps) {
  return (
    <Screen title={activityCopy.title} heading="large" onBack={onBack}>
      <ActivityFeed account={account} />
    </Screen>
  );
}

function ActivityFeed({ account }: { account: WalletAccount }) {
  const wallet = useWallet();
  const activity = useActivity(account.address);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [showHidden, setShowHidden] = useState(false);
  const [selected, setSelected] = useState<HistoryEntry | null>(null);
  const [replacing, setReplacing] = useState<Replacing | null>(null);
  const [lastReadMs, setLastReadMs] = useState<number | null>(null);
  const now = wallet.nowMs();
  const { refresh } = activity;

  useEffect(() => {
    // The age of the list on screen is when it was last read with a connection.
    if (activity.status === 'ready' && !offline) setLastReadMs(wallet.nowMs());
  }, [activity.status, offline, wallet]);

  const items = useMemo(
    () =>
      flattenActivity(
        filterEntries(
          showHidden ? [...activity.entries, ...activity.hidden] : activity.entries,
          filter,
        ),
        now,
        activity.isReplaceable,
      ),
    [activity.entries, activity.hidden, activity.isReplaceable, filter, now, showHidden],
  );

  const fiatOf = useEntryFiat();
  const open = useCallback((entry: HistoryEntry) => {
    setSelected(entry);
  }, []);
  const speedUp = useCallback((entry: HistoryEntry) => {
    setReplacing({ entry, kind: 'speed-up' });
  }, []);
  const cancel = useCallback((entry: HistoryEntry) => {
    setReplacing({ entry, kind: 'cancel' });
  }, []);
  const retry = useCallback(() => {
    setRefreshing(true);
    void refresh().finally(() => {
      setRefreshing(false);
    });
  }, [refresh]);

  const renderItem = useCallback(
    ({ item }: { item: ActivityItem }) =>
      item.kind === 'header' ? (
        <ActivityHeader label={item.label} />
      ) : (
        <ActivityRow
          entry={item.entry}
          nowMs={now}
          pendingSeconds={pendingSeconds(item.entry, now)}
          replaceable={item.replaceable}
          offline={offline}
          fiat={fiatOf(item.entry)}
          onOpen={open}
          onSpeedUp={speedUp}
          onCancel={cancel}
        />
      ),
    [cancel, fiatOf, now, offline, open, speedUp],
  );

  // A list that failed to load is still the list on the phone when the cause is no connection.
  const cached = offline && activity.entries.length > 0;
  const state =
    activity.status === 'loading' && !cached
      ? 'loading'
      : activity.status === 'error' && !offline
        ? 'error'
        : 'list';

  const header = (
    <View style={styles.header}>
      {activity.originalConfirmedFirst ? (
        <AppText variant="footnote">{activityCopy.originalConfirmed}</AppText>
      ) : null}
      {offline ? (
        <AppText variant="footnote" color="secondary" testID="activity-age">
          {lastReadMs === null
            ? activityCopy.savedOnPhone
            : activityCopy.updated(formatUpdated(lastReadMs, now))}
        </AppText>
      ) : null}
      <View
        style={styles.filters}
        accessibilityRole="radiogroup"
        accessibilityLabel={activityCopy.filterLabel}
      >
        {filters.map((key) => (
          <Chip
            key={key}
            label={activityCopy.filters[key]}
            selected={filter === key}
            onPress={() => {
              setFilter(key);
            }}
            testID={`history-filter-${key}`}
          />
        ))}
      </View>
      <ActivityPartial networks={activity.failedChains} />
    </View>
  );

  const footer = (
    <View>
      {activity.canLoadOlder && !offline ? (
        <View style={styles.footer}>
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
      {activity.hidden.length > 0 ? (
        <Row
          variant="navigation"
          title={
            showHidden ? activityCopy.hiddenLabel : activityCopy.showHidden(activity.hidden.length)
          }
          control="chevron"
          onPress={() => {
            setShowHidden((value) => !value);
          }}
          testID="hidden-entries"
        />
      ) : null}
    </View>
  );

  const empty =
    state === 'loading' ? (
      <ActivityLoading onRetry={retry} />
    ) : state === 'error' ? (
      <ActivityError onRetry={retry} />
    ) : (
      <ActivityEmpty />
    );

  return (
    <>
      <ScreenList
        data={state === 'list' ? items : []}
        keyExtractor={(item: ActivityItem) => item.key}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        {...(state === 'list' ? { ListFooterComponent: footer } : {})}
        stickyHeaderIndices={[]}
        onRefresh={retry}
        refreshing={refreshing}
        initialNumToRender={12}
        windowSize={7}
      />

      <ActivityDetailSheet
        entry={selected}
        fiat={selected === null ? null : fiatOf(selected)}
        nowMs={now}
        onDismiss={() => {
          setSelected(null);
        }}
      />

      <SpeedUpSheet
        entry={replacing?.entry ?? null}
        kind={replacing?.kind ?? 'speed-up'}
        account={account}
        offline={offline}
        onClose={() => {
          setReplacing(null);
        }}
        onSent={() => {
          void refresh();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  header: { gap: theme.space['3'], paddingBottom: theme.space['2'] },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
  footer: { paddingVertical: theme.space['4'] },
});

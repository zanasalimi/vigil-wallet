import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { IconButton } from '../components/IconButton';
import { TextField } from '../components/TextField';
import { Row } from '../components/Row';
import { activityCopy } from '../copy/activity';
import {
  filterEntries,
  searchEntries,
  type HistoryEntry,
  type HistoryFilter,
} from '../history/build';
import { flattenActivity, pendingSeconds, type ActivityItem } from '../history/rows';
import { useActivity } from '../history/useActivity';
import { useEntryFiat } from '../history/useEntryFiat';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { useWallet } from '../wallet/context';
import type { Wallet } from '../../modules/signer';
import { chipOf } from '../wallet/chipOf';
import { WalletChip } from '../components/WalletChip';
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
  /** The wallet the account came from, named at the top of the list. */
  walletShown?: Wallet | null;
  onBack: () => void;
}

const filters: readonly HistoryFilter[] = ['all', 'sent', 'received', 'approvals'];

export function HistoryScreen({ account, walletShown = null, onBack }: HistoryScreenProps) {
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  return (
    <Screen
      title={activityCopy.title}
      heading="large"
      onBack={onBack}
      trailing={
        <IconButton
          icon="search"
          label={activityCopy.search.label}
          onPress={() => {
            setSearching((value) => !value);
            setQuery('');
          }}
          testID="history-search"
        />
      }
    >
      <ActivityFeed
        account={account}
        walletShown={walletShown}
        query={searching ? query : ''}
        searching={searching}
        onQuery={setQuery}
      />
    </Screen>
  );
}

interface ActivityFeedProps {
  account: WalletAccount;
  walletShown: Wallet | null;
  searching: boolean;
  query: string;
  onQuery: (text: string) => void;
}

function ActivityFeed({ account, walletShown, searching, query, onQuery }: ActivityFeedProps) {
  const wallet = useWallet();
  const activity = useActivity(account.address);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [showHidden, setShowHidden] = useState(false);
  const [selected, setSelected] = useState<HistoryEntry | null>(null);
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
        searchEntries(
          filterEntries(
            showHidden ? [...activity.entries, ...activity.hidden] : activity.entries,
            filter,
          ),
          query,
        ),
        now,
        activity.isReplaceable,
      ),
    [activity.entries, activity.hidden, activity.isReplaceable, filter, now, query, showHidden],
  );

  const fiatOf = useEntryFiat();
  const open = useCallback((entry: HistoryEntry) => {
    setSelected(entry);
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
          account={account}
          onReplaced={retry}
        />
      ),
    [account, fiatOf, now, offline, open, retry],
  );

  // A list that failed to load is still the list on the phone when the cause is no connection.
  const cached = offline && activity.entries.length > 0;
  const state =
    activity.status === 'loading' && !cached
      ? 'loading'
      : activity.status === 'error' && !offline
        ? 'error'
        : 'list';

  const chip = chipOf(walletShown);
  const header = (
    <View style={styles.header}>
      {chip === null ? null : <WalletChip {...chip} testID="activity-wallet-chip" />}
      {searching ? (
        <TextField
          label={activityCopy.search.label}
          placeholder={activityCopy.search.placeholder}
          icon="search"
          value={query}
          onChangeText={onQuery}
          autoCapitalize="none"
          autoCorrect={false}
          testID="history-search-field"
        />
      ) : null}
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
    </>
  );
}

const styles = StyleSheet.create({
  header: { gap: theme.space['3'], paddingBottom: theme.space['2'] },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
  footer: { paddingVertical: theme.space['4'] },
});

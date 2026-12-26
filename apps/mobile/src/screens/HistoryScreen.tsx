import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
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
import { useEntryFeeFiat, useEntryFiat } from '../history/useEntryFiat';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { useWallet } from '../wallet/context';
import { chipFor } from '../wallet/chipOf';
import type { Wallet } from '../../modules/signer';
import { WalletTitleChip } from '../components/WalletTitleChip';
import type { WalletChipProps } from '../components/WalletChip';
import type { WalletAccount } from '../wallet/services';
import {
  ActivityEmpty,
  ActivityFilters,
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
  /** The wallet shown, for the chip under the title. */
  walletShown?: Wallet | null;
  onBack: () => void;
}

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
        query={searching ? query : ''}
        searching={searching}
        onQuery={setQuery}
        chip={chipFor(account, walletShown)}
      />
    </Screen>
  );
}

interface ActivityFeedProps {
  account: WalletAccount;
  searching: boolean;
  query: string;
  onQuery: (text: string) => void;
  chip: WalletChipProps;
}

function ActivityFeed({ account, searching, query, onQuery, chip }: ActivityFeedProps) {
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
  const feeFiatOf = useEntryFeeFiat();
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
          feeFiat={feeFiatOf(item.entry)}
          onOpen={open}
          account={account}
          onReplaced={retry}
        />
      ),
    [account, feeFiatOf, fiatOf, now, offline, open, retry],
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
      <ActivityFilters value={filter} onChange={setFilter} />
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
        ListHeaderComponent={
          <>
            <WalletTitleChip {...chip} />
            {header}
          </>
        }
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
  footer: { paddingVertical: theme.space['4'] },
});

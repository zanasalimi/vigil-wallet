import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Platform, RefreshControl, StyleSheet, View } from 'react-native';

import { useAlerts } from '../alerts/useAlerts';
import { AccountPill } from '../components/AccountPill';
import { ActionTile } from '../components/ActionTile';
import { AppText } from '../components/AppText';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { haptic } from '../components/haptics';
import { IconButton } from '../components/IconButton';
import { Row } from '../components/Row';
import { Skeleton } from '../components/Skeleton';
import { UnderlineTabs } from '../components/UnderlineTabs';
import { useSlowOp } from '../components/useSlowOp';
import { slowOpTimeouts } from '../components/slowOp';
import { copy } from '../copy/copy';
import { homeCopy } from '../copy/home';
import { SpeedUpSheet } from '../history/SpeedUpSheet';
import { useActivity } from '../history/useActivity';
import type { HistoryEntry } from '../history/build';
import { HomeBanners } from '../home/HomeBanners';
import { HomeHero } from '../home/HomeHero';
import { HomeTokenRow } from '../home/HomeTokenRow';
import type { HomeRow } from '../home/model';
import { useAfterFirstFrame } from '../home/useAfterFirstFrame';
import { useHomeData } from '../home/useHomeData';
import { useLayout } from '../layout/useLayout';
import { ProtectionPill } from '../protection/ProtectionPill';
import { useProtectionStatus } from '../protection/source';
import type { ProtectionLevel } from '../protection/status';
import { setTokenChoice } from '../store/persona';
import { useTabBarClearance } from '../shell/FloatingTabBar';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { TokenVisibilitySheet } from '../tokens/TokenVisibilitySheet';
import { useStore } from '../store/store';
import { useEnabledChains, useSettings, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { ActivityList } from './ActivityList';
import { Screen } from './Screen';

export interface HomeScreenProps {
  account: WalletAccount;
  onSend: () => void;
  onReceive: () => void;
  onApprovals: () => void;
  onVault: () => void;
  onAlerts: () => void;
  onScan: () => void;
  onOpenToken: (row: HomeRow) => void;
  onOpenActivity: (entry: HistoryEntry) => void;
  onBackUp: () => void;
  /** Opens Settings > Protection. */
  onProtection: () => void;
  /** True when Home was reached by a finished send, so the new pending row is in view. */
  showActivity?: boolean;
}

type Tab = 'tokens' | 'activity';

const skeletonRows = [0, 1, 2, 3, 4];

export function HomeScreen({
  account,
  onSend,
  onReceive,
  onApprovals,
  onVault,
  onAlerts,
  onScan,
  onOpenToken,
  onOpenActivity,
  onBackUp,
  onProtection,
  showActivity = false,
}: HomeScreenProps) {
  const wallet = useWallet();
  const settings = useSettings();
  const chains = useEnabledChains();
  const layout = useLayout();
  const clearance = useTabBarClearance();
  const settled = useAfterFirstFrame();
  const { model, status, refreshing, refresh } = useHomeData(account.address);
  const protection = useProtectionStatus();
  const { state: alertState } = useAlerts();

  const [tab, setTab] = useState<Tab>(showActivity ? 'activity' : 'tokens');
  useEffect(() => {
    if (showActivity) setTab('activity');
  }, [showActivity]);
  const [networkFilter, setNetworkFilter] = useState<number | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [confirming, setConfirming] = useState<{ row: HomeRow; mode: 'show' | 'hide' } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  // Rows trail in on the first load only; once they have, a refresh or a tab change shows them at once.
  const [staggering, setStaggering] = useState(true);

  const offline = status === 'offline';
  const loading = status === 'loading';
  const phase = useSlowOp({
    running: loading || refreshing,
    timeoutMs: slowOpTimeouts.chainRead,
    attempt,
  });
  const now = wallet.nowMs();
  const mainnet = settings.mode === 'mainnet';
  const compact = layout.compactHeight;
  // The core's status does not yet fold in what Home itself learned about the network.
  const level: ProtectionLevel = offline ? 'offline' : protection.level;

  useEffect(() => {
    if (model.loaded) setStaggering(false);
  }, [model.loaded]);

  const wasRefreshing = useRef(false);
  useEffect(() => {
    if (wasRefreshing.current && !refreshing && Platform.OS === 'ios') haptic('selection');
    wasRefreshing.current = refreshing;
  }, [refreshing]);

  const lastLevel = useRef(level);
  useEffect(() => {
    if (lastLevel.current !== level && level === 'limited') haptic('warning');
    lastLevel.current = level;
  }, [level]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
    void refresh();
  }, [refresh]);
  const keepWaiting = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);
  const openRow = useCallback(
    (row: HomeRow) => {
      onOpenToken(row);
    },
    [onOpenToken],
  );
  const askToShow = useCallback((row: HomeRow) => {
    setConfirming({ row, mode: 'show' });
  }, []);
  // Only a token that was added can be hidden; the network's own coin always stays.
  const askToHide = useCallback((row: HomeRow) => {
    if (row.token !== null) setConfirming({ row, mode: 'hide' });
  }, []);

  const rows =
    networkFilter === null ? model.rows : model.rows.filter((row) => row.chainId === networkFilter);
  const empty = model.loaded && model.rows.every((row) => row.balance === 0n);
  const age = model.oldestAtMs === null ? null : formatUpdated(model.oldestAtMs, now);
  const openCount = alertState.openCount;
  const pill = <ProtectionPill level={level} onPress={onProtection} />;

  const header = (
    <View style={styles.header}>
      <View style={styles.bar}>
        <AccountPill name={account.name} />
        <View style={styles.actions}>
          {compact ? pill : null}
          <View>
            <IconButton
              icon="bell"
              label={homeCopy.bell(openCount)}
              onPress={onAlerts}
              testID="alerts"
            />
            {openCount > 0 ? (
              <View style={styles.badge} testID="alerts-badge" importantForAccessibility="no">
                <AppText variant="caption" weight="600" color="inverse">
                  {String(openCount)}
                </AppText>
              </View>
            ) : null}
          </View>
          <IconButton icon="scan" label={homeCopy.scan} onPress={onScan} testID="scan" />
        </View>
      </View>

      <HomeHero
        hero={model.loaded ? model.hero : null}
        offline={offline}
        age={age}
        phase={phase}
        onKeepWaiting={keepWaiting}
        onTryAgain={retry}
        compact={compact}
        pill={pill}
      />

      <View style={styles.tiles}>
        <ActionTile
          label={copy.home.send}
          icon="send"
          variant="primary"
          onPress={onSend}
          testID="tile-send"
        />
        <ActionTile
          label={copy.home.receive}
          icon="receive"
          onPress={onReceive}
          testID="tile-receive"
        />
        <ActionTile
          label={copy.home.approvals}
          icon="approvals"
          onPress={onApprovals}
          testID="tile-approvals"
        />
        <ActionTile label={copy.vault.tile} icon="vault" onPress={onVault} testID="tile-vault" />
      </View>

      {settled ? (
        <HomeBanners
          account={account}
          unreachable={model.unreachableChains}
          offline={offline}
          retrying={refreshing}
          onBackUp={onBackUp}
          onApprovals={onApprovals}
          onAlerts={onAlerts}
          onProtection={onProtection}
          onRetry={retry}
        />
      ) : null}

      <UnderlineTabs
        label={homeCopy.tabs.label}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: 'tokens', label: homeCopy.tabs.tokens },
          { key: 'activity', label: homeCopy.tabs.activity, testID: 'home-tab-activity' },
        ]}
      />

      {tab === 'tokens' && chains.length > 1 ? (
        <View
          style={styles.chips}
          accessibilityRole="radiogroup"
          accessibilityLabel={copy.common.network}
        >
          <Chip
            label={homeCopy.allNetworks}
            selected={networkFilter === null}
            onPress={() => {
              setNetworkFilter(null);
            }}
          />
          {chains.map((chain) => (
            <Chip
              key={chain.id}
              label={chain.name}
              selected={networkFilter === chain.id}
              onPress={() => {
                setNetworkFilter(chain.id);
              }}
            />
          ))}
        </View>
      ) : null}
    </View>
  );

  const footer =
    tab === 'activity' ? (
      <HomeActivity account={account} nowMs={now} onOpen={onOpenActivity} />
    ) : !model.loaded ? (
      <View
        style={styles.skeletons}
        accessible
        accessibilityState={{ busy: true }}
        accessibilityLabel={homeCopy.loading.rows}
        testID="home-skeleton"
      >
        {skeletonRows.map((key) => (
          <Skeleton key={key} width="100%" height={theme.size['row-min']} radius="md" />
        ))}
      </View>
    ) : (
      <>
        {empty ? (
          <EmptyState
            mood="sleep"
            title={homeCopy.empty.title}
            body={homeCopy.empty.body}
            actionLabel={copy.home.receive}
            onAction={onReceive}
            testID="home-empty"
          />
        ) : null}
        {model.hidden.length > 0 ? (
          <View>
            <Row
              variant="navigation"
              title={homeCopy.hiddenGroup(model.hidden.length)}
              subtitle={homeCopy.hiddenLine}
              expanded={showHidden}
              control="chevron"
              onPress={() => {
                setShowHidden((value) => !value);
              }}
              testID="hidden-toggle"
            />
            {showHidden
              ? model.hidden.map((row, index) => (
                  <HomeTokenRow
                    key={row.key}
                    row={row}
                    index={index}
                    stagger={false}
                    priceNote={false}
                    dimmed
                    onOpen={askToShow}
                    onHold={askToShow}
                  />
                ))
              : null}
          </View>
        ) : null}
      </>
    );

  return (
    <Screen>
      <FlatList
        data={tab === 'tokens' && model.loaded && !empty ? rows : []}
        keyExtractor={(row) => row.key}
        renderItem={({ item, index }) => (
          <HomeTokenRow
            row={item}
            index={index}
            stagger={staggering}
            priceNote={mainnet}
            onOpen={openRow}
            onHold={askToHide}
          />
        )}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        contentContainerStyle={[styles.content, { paddingBottom: clearance }]}
        initialNumToRender={10}
        windowSize={7}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              void refresh();
            }}
            tintColor={theme.color.text.secondary}
          />
        }
      />

      <TokenVisibilitySheet
        visible={confirming !== null}
        mode={confirming?.mode ?? 'show'}
        symbol={confirming?.row.symbol ?? ''}
        onConfirm={() => {
          if (confirming !== null && confirming.row.token !== null) {
            const { chainId, token } = confirming.row;
            wallet.persona.set((data) =>
              setTokenChoice(data, chainId, token, confirming.mode === 'hide' ? 'hidden' : 'shown'),
            );
          }
          setConfirming(null);
        }}
        onDismiss={() => {
          setConfirming(null);
        }}
      />
    </Screen>
  );
}

/** Mounted only once the Activity tab is opened, so Home's first frame does not load history. */
function HomeActivity({
  account,
  nowMs,
  onOpen,
}: {
  account: WalletAccount;
  nowMs: number;
  onOpen: (entry: HistoryEntry) => void;
}) {
  const wallet = useWallet();
  const activity = useActivity(account.address);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const [replacing, setReplacing] = useState<{
    entry: HistoryEntry;
    kind: 'speed-up' | 'cancel';
  } | null>(null);
  return (
    <>
      <ActivityList
        activity={activity}
        nowMs={nowMs}
        onOpen={onOpen}
        onRetry={() => {
          void activity.refresh();
        }}
        onSpeedUp={(entry) => {
          setReplacing({ entry, kind: 'speed-up' });
        }}
        onCancel={(entry) => {
          setReplacing({ entry, kind: 'cancel' });
        }}
        offline={offline}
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
          void activity.refresh();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
  header: { gap: theme.space['4'], paddingBottom: theme.space['2'] },
  bar: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  actions: { alignItems: 'center', flexDirection: 'row', gap: theme.space['1'] },
  badge: {
    alignItems: 'center',
    backgroundColor: theme.color.status.danger,
    borderRadius: theme.radius.full,
    justifyContent: 'center',
    minWidth: theme.space['5'],
    paddingHorizontal: theme.space['1'],
    position: 'absolute',
    right: 0,
    top: 0,
  },
  tiles: { flexDirection: 'row', gap: theme.space['2.5'] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
  skeletons: { gap: theme.space['3'] },
});

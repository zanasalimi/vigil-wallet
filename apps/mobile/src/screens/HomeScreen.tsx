import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, StyleSheet, View } from 'react-native';

import { useAlerts } from '../alerts/useAlerts';
import { ActionTile } from '../components/ActionTile';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { announce } from '../components/a11y';
import { haptic } from '../components/haptics';
import { IconButton } from '../components/IconButton';
import { PullToRefresh } from '../components/PullToRefresh';
import { Row } from '../components/Row';
import { Skeleton } from '../components/Skeleton';
import { Toast } from '../components/Toast';
import { UnderlineTabs } from '../components/UnderlineTabs';
import { useSlowOp } from '../components/useSlowOp';
import { slowOpTimeouts } from '../components/slowOp';
import { GuardPill } from '../components/GuardPill';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { homeCopy } from '../copy/home';
import { walletCopy } from '../copy/wallets';
import { useActivity } from '../history/useActivity';
import { useEntryFeeFiat, useEntryFiat } from '../history/useEntryFiat';
import type { HistoryEntry } from '../history/build';
import { WalletMenu } from '../home/WalletMenu';
import { HomeBanners } from '../home/HomeBanners';
import { HomeChip } from '../home/HomeChip';
import { VaultActivity } from '../home/VaultActivity';
import { HomeHero } from '../home/HomeHero';
import { HomeTokenRow } from '../home/HomeTokenRow';
import { heldRows, type HomeRow } from '../home/model';
import { useAfterFirstFrame } from '../home/useAfterFirstFrame';
import { useHomeData } from '../home/useHomeData';
import { useVaultHome } from '../home/useVaultHome';
import { useLayout } from '../layout/useLayout';
import { ProtectionPill } from '../protection/ProtectionPill';
import { useProtectionStatus } from '../protection/source';
import type { ProtectionLevel } from '../protection/status';
import { markWalletMenuExplained, setTokenChoice } from '../store/persona';
import { useTabBarClearance } from '../shell/TabBar';
import {
  homeHeaderHeight,
  homeSectionGap,
  homeTilesTop,
  pipRight,
  pipRing,
  pipSize,
  pipTop,
} from '../components/metrics';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { TokenVisibilitySheet } from '../tokens/TokenVisibilitySheet';
import { useStore } from '../store/store';
import { useActiveChain, useSettings, useWallet } from '../wallet/context';
import { AddWalletSheet } from '../wallet/add/AddWalletSheet';
import { renderWatchScanner } from '../wallet/add/WatchScanner';
import { ChooseWalletSheet } from '../wallet/ChooseWalletSheet';
import { GuardianNoticeSheet } from '../wallet/GuardianNoticeSheet';
import { useGuardianNotice } from '../wallet/useGuardianNotice';
import type { HomeWallets } from '../wallet/useHomeWallets';
import type { WalletsState } from '../wallet/useWallets';
import { TopUpHost } from '../vaultbook/tab/TopUpHost';
import { useWalletAmounts } from '../wallet/useWalletAmounts';
import type { VaultEntry } from '../wallet/vaultEntries';
import type { Wallet, WalletId } from '../../modules/signer';
import type { WalletAccount } from '../wallet/services';
import { ActivityDetailSheet } from './ActivityDetailSheet';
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
  onBackUp: () => void;
  /** Opens Settings > Protection. */
  onProtection: () => void;
  /** True when Home was reached by a finished send, so the new pending row is in view. */
  showActivity?: boolean;
  /** The signer's wallet list and the selection. Without it the pill shows only `account`. */
  wallets?: HomeWallets;
  /** A vault row of the wallet menu was picked. */
  onOpenVaultEntry?: (entry: VaultEntry) => void;
  /** What the tiles of a vault on Home open. The ids are the vault screens' own. */
  vaultNav?: VaultNav;
  /** A wallet picked from the notices opens its detail screen. The selection does not change. */
  onOpenWallet?: (id: WalletId) => void;
}

export interface VaultNav {
  withdraw: (id: string) => void;
  receive: (id: string) => void;
  details: (id: string) => void;
  openToken: (row: HomeRow, safe: string) => void;
}

const noVaultNav: VaultNav = {
  withdraw: () => undefined,
  receive: () => undefined,
  details: () => undefined,
  openToken: () => undefined,
};

type Tab = 'tokens' | 'activity';

const skeletonRows = [0, 1, 2, 3, 4];
const loadingWallets: WalletsState = { status: 'loading' };
const noneDropped: { id: WalletId; name: string }[] = [];

export function HomeScreen({
  account,
  onSend,
  onReceive,
  onApprovals,
  onVault,
  onAlerts,
  onScan,
  onOpenToken,
  onBackUp,
  onProtection,
  showActivity = false,
  wallets: view,
  onOpenVaultEntry = onVault,
  vaultNav = noVaultNav,
  onOpenWallet = () => undefined,
}: HomeScreenProps) {
  const wallet = useWallet();
  const settings = useSettings();
  const layout = useLayout();
  const clearance = useTabBarClearance();
  const settled = useAfterFirstFrame();
  const own = useHomeData(account.address);
  const picked = view?.selection?.selection;
  const chosenVault =
    picked?.kind === 'vault'
      ? view?.vaults.find(
          (entry) =>
            entry.vault.chainId === picked.vault.chainId &&
            entry.vault.safe.toLowerCase() === picked.vault.safe.toLowerCase(),
        )
      : undefined;
  const vault = useVaultHome(chosenVault);
  const vaultOn = chosenVault !== undefined;
  const model = vaultOn ? vault.model : own.model;
  const status = vaultOn ? vault.status : own.status;
  const refreshing = vaultOn ? false : own.refreshing;
  const refresh = useCallback(async () => {
    if (vaultOn) vault.reload();
    else await own.refresh();
  }, [vaultOn, vault, own]);
  const protection = useProtectionStatus();
  const { state: alertState } = useAlerts();

  const [tab, setTab] = useState<Tab>(showActivity ? 'activity' : 'tokens');
  useEffect(() => {
    if (showActivity) setTab('activity');
  }, [showActivity]);
  const [showHidden, setShowHidden] = useState(false);
  const [confirming, setConfirming] = useState<{ row: HomeRow; mode: 'show' | 'hide' } | null>(
    null,
  );
  const [atTop, setAtTop] = useState(true);
  const [attempt, setAttempt] = useState(0);
  // Rows trail in on the first load only; once they have, a refresh or a tab change shows them at once.
  const [staggering, setStaggering] = useState(true);
  // Another wallet's list trails in again over the old one fading out, as the kit swaps its tabs.
  const switchKey =
    chosenVault === undefined ? account.walletId : `vault:${chosenVault.vault.safe}`;
  const [shownKey, setShownKey] = useState(switchKey);
  const switched = shownKey !== switchKey;
  useEffect(() => {
    if (switched) setShownKey(switchKey);
  }, [switched, switchKey]);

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
      if (chosenVault !== undefined) vaultNav.openToken(row, chosenVault.vault.safe);
      else onOpenToken(row);
    },
    [onOpenToken, vaultNav, chosenVault],
  );
  const askToShow = useCallback((row: HomeRow) => {
    setConfirming({ row, mode: 'show' });
  }, []);
  // Only a token that was added can be hidden; the network's own coin always stays.
  const askToHide = useCallback((row: HomeRow) => {
    if (row.token !== null) setConfirming({ row, mode: 'hide' });
  }, []);

  const amountOf = useWalletAmounts();
  const explained = useStore(wallet.persona, (data) => data.walletMenuExplained);
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  // Without the signer's list the pill shows the one wallet Home was opened for.
  const listed = view?.state.status === 'ready' ? view.state.wallets : null;
  const stand: Wallet = {
    id: account.walletId,
    kind: 'derived',
    name: account.name,
    address: account.address,
    canSign: true,
    ownsVault: false,
    accountIndex: null,
  };
  const menuWallets: readonly Wallet[] =
    listed ?? (view?.state.status === 'unreadable' ? [view.state.first] : [stand]);
  const menuSelection = picked ?? { kind: 'wallet' as const, id: account.walletId };
  const current =
    chosenVault === undefined
      ? { name: account.name, address: account.address }
      : { name: chosenVault.name, address: null };

  const activeChain = useActiveChain();
  const rows = useMemo(() => heldRows(model.rows, activeChain.id), [model.rows, activeChain.id]);
  const age = model.oldestAtMs === null ? null : formatUpdated(model.oldestAtMs, now);
  const openCount = alertState.openCount;
  const watching =
    !vaultOn && listed?.find((entry) => entry.id === account.walletId)?.kind === 'watch';
  // Open alerts take the pill, as the design draws it: it is the one place a red alert shows on Home.
  const protectionPill =
    openCount > 0 ? (
      <GuardPill
        tone="danger"
        label={alertsCopy.pill.needsYou(openCount)}
        description={alertsCopy.pill.needsYouSpoken(openCount)}
        onPress={onAlerts}
        testID="alerts-pill"
      />
    ) : (
      <ProtectionPill level={level} onPress={onProtection} />
    );
  const pill =
    vaultOn || watching ? (
      <View style={styles.pillRow}>
        {protectionPill}
        {vaultOn ? (
          <HomeChip label={walletCopy.vaultHome.chip} icon="vault" testID="vault-chip" />
        ) : (
          <HomeChip label={walletCopy.chip.watch} testID="watch-chip" />
        )}
      </View>
    ) : (
      protectionPill
    );
  const vaultId = vault.summary?.id;
  const [choosingRemove, setChoosingRemove] = useState(false);
  const guardian = useGuardianNotice(view?.dropped ?? noneDropped);
  const unlisted = view?.state.status === 'ready' ? view.state.unlisted : 0;
  const lastUnlisted = useRef(unlisted);
  useEffect(() => {
    // The notice is not dismissible, so it can only go by the unlisted keys appearing in the list.
    if (lastUnlisted.current > 0 && unlisted === 0)
      setToast(walletCopy.notices.unlisted.shownAgain);
    lastUnlisted.current = unlisted;
  }, [unlisted]);
  const restoreNote = useStore(wallet.persona, (data) => data.restoreNote);
  const found = listed?.length ?? 0;
  const toasted = useRef(false);
  useEffect(() => {
    if (!settled || restoreNote !== 'pending' || toasted.current || found < 2) return;
    toasted.current = true;
    setToast(walletCopy.notices.restore.found(found));
  }, [settled, restoreNote, found]);
  const [toppingUp, setToppingUp] = useState(false);

  const vaultTiles = (above: boolean) => {
    const states = vault.tiles;
    if (states === null || chosenVault === undefined) return null;
    const off = (key: 'withdraw' | 'receive' | 'topUp' | 'details', needsId: boolean) =>
      states.disabled[key] || (needsId && vaultId === undefined) ? 'disabled' : 'default';
    const names = walletCopy.vaultHome.tiles;
    return (
      <View>
        <View testID="home-tiles" style={[styles.tiles, above ? { marginTop: 0 } : null]}>
          <ActionTile
            label={names.withdraw}
            icon="send"
            variant="primary"
            state={off('withdraw', true)}
            onPress={() => {
              if (vaultId !== undefined) vaultNav.withdraw(vaultId);
            }}
            testID="tile-withdraw"
          />
          <ActionTile
            label={names.receive}
            icon="receive"
            state={off('receive', false)}
            onPress={() => {
              vaultNav.receive(chosenVault.vault.safe);
            }}
            testID="tile-receive"
          />
          <ActionTile
            label={names.topUp}
            icon="plus"
            state={off('topUp', true)}
            onPress={() => {
              setToppingUp(true);
            }}
            testID="tile-top-up"
          />
          <ActionTile
            label={names.details}
            icon="info"
            state={off('details', true)}
            onPress={() => {
              if (vaultId !== undefined) vaultNav.details(vaultId);
            }}
            testID="tile-details"
          />
        </View>
        {states.withdrawReason === null ? null : (
          <AppText
            variant="footnote"
            color="secondary"
            style={styles.reason}
            testID="withdraw-reason"
          >
            {states.withdrawReason}
          </AppText>
        )}
      </View>
    );
  };

  const tiles = (above: boolean) =>
    vaultOn ? (
      vaultTiles(above)
    ) : (
      <View
        testID="home-tiles"
        style={[
          styles.tiles,
          // The kit's test-mode frame leaves 22 above the tiles and its dollar frame leaves 26; a
          // banner above them already sets the gap.
          above
            ? { marginTop: 0 }
            : model.loaded && model.hero.kind === 'native'
              ? { marginTop: homeSectionGap }
              : null,
        ]}
      >
        <ActionTile
          label={copy.home.send}
          icon="send"
          wide
          state={watching ? 'disabled' : 'default'}
          onPress={onSend}
          testID="tile-send"
        />
        <ActionTile
          label={copy.home.receive}
          icon="receive"
          wide
          state={watching ? 'disabled' : 'default'}
          onPress={onReceive}
          testID="tile-receive"
        />
        <ActionTile
          label={copy.home.approvals}
          icon="approvals"
          wide
          variant="primary"
          onPress={onApprovals}
          testID="tile-approvals"
        />
      </View>
    );

  const header = (
    <View style={styles.header}>
      <View style={styles.bar}>
        <WalletMenu
          current={current}
          wallets={menuWallets}
          vaults={view?.vaults ?? []}
          selection={menuSelection}
          amountOf={amountOf}
          offline={offline}
          discovering={view?.state.status === 'ready' && view.state.discoveryPending}
          explained={explained}
          onExplained={() => {
            wallet.persona.set(markWalletMenuExplained);
          }}
          onPick={(next) => {
            view?.selection?.select(next);
            const name =
              next.kind === 'wallet'
                ? menuWallets.find((entry) => entry.id === next.id)?.name
                : view?.vaults.find((entry) => entry.vault.safe === next.vault.safe)?.name;
            if (name !== undefined) announce(walletCopy.menu.switchedTo(name));
          }}
          onOpenVault={(entry) => {
            const id = vault.idOf(entry);
            if (entry.state === 'mismatch' && id !== undefined) vaultNav.details(id);
            else onOpenVaultEntry(entry);
          }}
          onAdd={() => {
            if (view?.state.status === 'ready') setAdding(true);
          }}
        />
        <View style={styles.actions}>
          {compact ? pill : null}
          <IconButton icon="scan" label={homeCopy.scan} onPress={onScan} testID="scan" />
          <View>
            <IconButton
              icon="bell"
              label={homeCopy.bell(openCount)}
              onPress={onAlerts}
              testID="alerts"
            />
            {openCount > 0 ? (
              <View
                style={styles.pip}
                testID="alerts-badge"
                pointerEvents="none"
                importantForAccessibility="no"
              />
            ) : null}
          </View>
        </View>
      </View>

      {view?.state.status === 'unreadable' ? (
        <View style={styles.notice}>
          <Banner
            variant="warning"
            title={walletCopy.notices.unreadable.title}
            message={walletCopy.notices.unreadable.body}
            actionLabel={walletCopy.notices.unreadable.retry}
            onAction={view.refresh}
            testID="wallets-unreadable"
          />
        </View>
      ) : null}

      <HomeHero
        hero={model.loaded ? model.hero : null}
        phase={phase}
        onKeepWaiting={keepWaiting}
        onTryAgain={retry}
        compact={compact}
        pill={pill}
        walletKey={chosenVault === undefined ? account.address : chosenVault.vault.safe}
        {...(chosenVault === undefined
          ? {}
          : {
              spoken: (amount: string) => walletCopy.vaultHome.heroLabel(chosenVault.name, amount),
            })}
      />

      {settled ? (
        <HomeBanners
          unreachable={model.unreachableChains}
          offline={offline}
          offlineSince={age}
          walletsState={view?.state ?? loadingWallets}
          retrying={refreshing}
          onBackUp={onBackUp}
          onApprovals={onApprovals}
          onAlerts={onAlerts}
          onProtection={onProtection}
          onRetry={retry}
          onChooseRemove={() => {
            setChoosingRemove(true);
          }}
          {...(vaultOn
            ? {
                vaultNotices: vault.notices,
                onOpenVault: () => {
                  if (vaultId !== undefined) vaultNav.details(vaultId);
                },
              }
            : {})}
        >
          {tiles}
        </HomeBanners>
      ) : (
        tiles(false)
      )}

      {watching ? (
        <AppText
          variant="footnote"
          color="secondary"
          style={styles.reason}
          testID="watch-only-note"
        >
          {walletCopy.watchOnlyLine}
        </AppText>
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
    </View>
  );

  const footer =
    tab === 'activity' && vaultOn ? (
      <VaultActivity
        summary={vault.summary}
        symbol={vault.snapshot?.network.symbol ?? ''}
        decimals={vault.snapshot?.network.decimals ?? 18}
        nowSeconds={vault.nowSeconds}
      />
    ) : tab === 'activity' ? (
      <HomeActivity account={account} nowMs={now} />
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
      <PullToRefresh
        atTop={atTop}
        refreshing={refreshing}
        onRefresh={() => {
          void refresh();
        }}
      >
        <FlatList
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          data={tab === 'tokens' && model.loaded ? rows : []}
          keyExtractor={(row) => `${String(switchKey)}:${row.key}`}
          renderItem={({ item, index }) => (
            <HomeTokenRow
              row={item}
              index={index}
              stagger={staggering || switched}
              priceNote={mainnet}
              onOpen={openRow}
              {...(vaultOn ? {} : { onHold: askToHide })}
            />
          )}
          ListHeaderComponent={header}
          ListFooterComponent={footer}
          contentContainerStyle={[styles.content, { paddingBottom: clearance }]}
          initialNumToRender={10}
          windowSize={7}
          onScroll={(event) => {
            setAtTop(event.nativeEvent.contentOffset.y <= 0);
          }}
          scrollEventThrottle={16}
        />
      </PullToRefresh>

      {listed !== null && view?.state.status === 'ready' ? (
        <AddWalletSheet
          visible={adding}
          renderScanner={renderWatchScanner}
          wallets={listed}
          limit={view.state.limit}
          keysExhausted={view.state.keysExhausted}
          onClose={() => {
            setAdding(false);
          }}
          onAdded={(added, message) => {
            setAdding(false);
            setToast(message);
            view.chooseWhenListed(added.id);
          }}
        />
      ) : null}

      {toppingUp && vault.summary !== undefined && vault.snapshot !== null ? (
        <TopUpHost
          target={{ kind: 'vault', vaultId: vault.summary.id }}
          vaultName={vault.summary.name}
          payerName={listed?.find((entry) => entry.id === chosenVault?.owner)?.name ?? null}
          symbol={vault.snapshot.network.symbol}
          decimals={vault.snapshot.network.decimals}
          onClose={() => {
            setToppingUp(false);
            vault.reload();
          }}
          onReceive={() => {
            setToppingUp(false);
            if (chosenVault !== undefined) vaultNav.receive(chosenVault.vault.safe);
          }}
        />
      ) : null}

      {listed !== null && view?.state.status === 'ready' && listed[0] !== undefined ? (
        <ChooseWalletSheet
          visible={choosingRemove}
          variant="remove"
          wallets={listed}
          lastSigning={listed[0].id}
          limit={view.state.limit}
          keysExhausted={view.state.keysExhausted}
          amountOf={amountOf}
          onPick={(picked) => {
            setChoosingRemove(false);
            onOpenWallet(picked.id);
          }}
          onClose={() => {
            setChoosingRemove(false);
          }}
          onAddWallet={() => {
            setChoosingRemove(false);
          }}
          onChooseRemove={() => {
            setChoosingRemove(false);
          }}
        />
      ) : null}

      <GuardianNoticeSheet
        visible={guardian.notice !== null}
        name={guardian.notice?.name ?? ''}
        sessionsEnded={guardian.notice?.sessionsEnded ?? false}
        onDismiss={guardian.dismiss}
      />

      <Toast
        visible={toast !== null}
        kind="success"
        message={toast ?? ''}
        bottomOffset={clearance}
        onDismiss={() => {
          setToast(null);
        }}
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
function HomeActivity({ account, nowMs }: { account: WalletAccount; nowMs: number }) {
  const [selected, setSelected] = useState<HistoryEntry | null>(null);
  const wallet = useWallet();
  const activity = useActivity(account.address);
  const fiatOf = useEntryFiat();
  const feeFiatOf = useEntryFeeFiat();
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  return (
    <>
      <ActivityList
        activity={activity}
        nowMs={nowMs}
        onOpen={setSelected}
        onRetry={() => {
          void activity.refresh();
        }}
        account={account}
        offline={offline}
        fiatOf={fiatOf}
        feeFiatOf={feeFiatOf}
      />
      <ActivityDetailSheet
        entry={selected}
        fiat={selected === null ? null : fiatOf(selected)}
        nowMs={nowMs}
        onDismiss={() => {
          setSelected(null);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: theme.space['screen-gutter'] },
  header: { paddingBottom: theme.space['1.5'] },
  notice: { marginBottom: theme.space['3'] },
  bar: {
    alignItems: 'center',
    flexDirection: 'row',
    height: homeHeaderHeight,
    justifyContent: 'space-between',
  },
  actions: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  // A dot, not a number: the bell's label carries the count. The ring in the button's own colour
  // keeps it clear of the glyph.
  pip: {
    backgroundColor: theme.color.status.danger,
    borderColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    borderWidth: pipRing,
    height: pipSize + 2 * pipRing,
    position: 'absolute',
    right: pipRight - pipRing,
    top: pipTop - pipRing,
    width: pipSize + 2 * pipRing,
  },
  tiles: {
    flexDirection: 'row',
    gap: theme.space['2.5'],
    marginBottom: homeSectionGap,
    marginTop: homeTilesTop,
  },
  skeletons: { gap: theme.space['3'] },
  pillRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
  reason: { marginBottom: theme.space['3'] },
});

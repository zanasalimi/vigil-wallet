import { useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { AlertBanners } from '../alerts/AlertBanners';
import { useAlerts } from '../alerts/useAlerts';
import { homeBanner } from '../approvals/banner';
import { useApprovals } from '../approvals/useApprovals';
import { alertsCopy } from '../copy/alerts';
import { AppText } from '../components/AppText';
import { AccountPill } from '../components/AccountPill';
import { BalanceText } from '../components/BalanceText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { GuardPill } from '../components/GuardPill';
import { EmptyState } from '../components/EmptyState';
import { IconButton } from '../components/IconButton';
import { ActionTile } from '../components/ActionTile';
import { haptic } from '../components/haptics';
import { Row } from '../components/Row';
import { Sheet } from '../components/Sheet';
import { Skeleton, SkeletonGroup } from '../components/Skeleton';
import { TokenAvatar } from '../components/TokenAvatar';
import { UnderlineTabs } from '../components/UnderlineTabs';
import { copy } from '../copy/copy';
import { useHomeData } from '../home/useHomeData';
import type { HomeRow } from '../home/model';
import type { HistoryEntry } from '../history/build';
import { useActivity } from '../history/useActivity';
import { isBackedUp, setTokenChoice } from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { useEnabledChains, useSettings, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { useTabBarClearance } from '../shell/FloatingTabBar';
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
}

type Tab = 'tokens' | 'activity';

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
}: HomeScreenProps) {
  const wallet = useWallet();
  const backedUp = useStore(wallet.persona, (data) => isBackedUp(data.backup));
  const settings = useSettings();
  const chains = useEnabledChains();
  const { model, status, refreshing, refresh } = useHomeData(account.address);
  const activity = useActivity(account.address);
  const { state: alertState } = useAlerts();
  const { state: approvalState } = useApprovals(account);
  const dismissed = useStore(wallet.persona, (data) => data.approvalBannerDismissed);
  const approvalBanner = homeBanner(
    approvalState.chains.flatMap((chain) => chain.rows),
    dismissed,
  );
  const [tab, setTab] = useState<Tab>('tokens');
  const [networkFilter, setNetworkFilter] = useState<number | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [confirming, setConfirming] = useState<HomeRow | null>(null);
  const now = wallet.nowMs();
  const clearance = useTabBarClearance();
  // Offline the app cannot vouch for anything, so it says nothing rather than "Protected".
  const pill = status === 'offline' ? null : <GuardPill label={copy.home.protected} />;

  const rows = model.rows.filter((row) => networkFilter === null || row.chainId === networkFilter);
  const empty = model.loaded && model.rows.every((row) => row.balance === 0n);
  const mainnet = settings.mode === 'mainnet';
  const unreachable = model.unreachableChains;

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: clearance }]}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              if (Platform.OS === 'ios') haptic('primary-press');
              void refresh();
            }}
            tintColor={theme.color.text.secondary}
          />
        }
      >
        <View style={styles.header}>
          <AccountPill name={account.name} />
          <View style={styles.headerActions}>
            <View>
              <IconButton
                icon="bell"
                label={alertsCopy.entry(alertState.openCount)}
                onPress={onAlerts}
                testID="alerts"
              />
              {alertState.openCount > 0 ? (
                <View style={styles.badge} testID="alerts-badge">
                  <AppText variant="caption" weight="600" color="inverse">
                    {String(alertState.openCount)}
                  </AppText>
                </View>
              ) : null}
            </View>
            <IconButton icon="scan" label="Scan a code" onPress={onScan} testID="scan" />
          </View>
        </View>

        <View style={styles.hero} testID="home-balance">
          {!model.loaded ? (
            <SkeletonGroup label={copy.common.loading}>
              <Skeleton width={180} height={44} radius="md" />
            </SkeletonGroup>
          ) : model.hero.kind === 'native' ? (
            <>
              <BalanceText text={model.hero.text} />
              <AppText variant="footnote" color="secondary">
                {copy.home.testnetNote}
              </AppText>
            </>
          ) : (
            <>
              <BalanceText text={model.hero.total ?? copy.home.priceUnavailable} />
              <View style={styles.meta}>
                {model.hero.delta !== null && model.hero.percent !== null ? (
                  <Delta
                    text={copy.home.delta(model.hero.delta, model.hero.percent)}
                    negative={model.hero.deltaNegative}
                  />
                ) : null}
                {pill}
              </View>
              {model.hero.unpriced > 0 && model.hero.total !== null ? (
                <AppText variant="footnote" color="secondary">
                  {copy.home.unpricedHoldings(model.hero.unpriced)}
                </AppText>
              ) : null}
            </>
          )}
          {model.hero.kind === 'native' && model.loaded ? pill : null}
          {model.oldestAtMs === null ? null : (
            <AppText variant="footnote" color="secondary">
              {status === 'offline'
                ? copy.home.offlineUpdated(formatUpdated(model.oldestAtMs, now))
                : copy.home.updated(formatUpdated(model.oldestAtMs, now))}
            </AppText>
          )}
        </View>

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

        <AlertBanners surface="home" onOpenAlerts={onAlerts} onReviewApprovals={onApprovals} />
        {approvalBanner === null ? null : (
          <Banner
            variant="warning"
            title={approvalBanner.title}
            message={approvalBanner.message}
            actionLabel={copy.home.approvals}
            onAction={onApprovals}
            onDismiss={() => {
              wallet.persona.set((data) => ({
                ...data,
                approvalBannerDismissed: approvalBanner.signature,
              }));
            }}
            testID="home-banner-approvals"
          />
        )}
        {mainnet ? (
          <Banner
            variant="warning"
            title={copy.network.mainnetBannerTitle}
            message={copy.network.mainnetBannerBody}
          />
        ) : null}
        {backedUp ? null : (
          <Banner
            variant="backup"
            title={copy.backup.bannerTitle}
            message={copy.backup.bannerBody}
            actionLabel={copy.backup.bannerAction}
            onAction={onBackUp}
            link
            testID="home-banner-backup"
          />
        )}

        {unreachable.map((name) => (
          <AppText key={name} variant="footnote" color="secondary" style={styles.notice}>
            {copy.network.unreachable(
              name,
              model.oldestAtMs === null ? '' : formatUpdated(model.oldestAtMs, now),
            )}
          </AppText>
        ))}

        <UnderlineTabs
          label="Home view"
          value={tab}
          onChange={setTab}
          tabs={[
            { key: 'tokens', label: copy.home.tabs.tokens },
            { key: 'activity', label: copy.home.tabs.activity, testID: 'home-tab-activity' },
          ]}
        />

        {tab === 'activity' ? (
          <ActivityList
            activity={activity}
            nowMs={now}
            onOpen={onOpenActivity}
            onRetry={() => {
              void activity.refresh();
            }}
          />
        ) : (
          <>
            {chains.length > 1 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chips}
                accessibilityRole="radiogroup"
                accessibilityLabel={copy.common.network}
              >
                <Chip
                  label={copy.home.allNetworks}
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
              </ScrollView>
            ) : null}

            {!model.loaded ? (
              <View
                style={styles.skeletons}
                accessible
                accessibilityState={{ busy: true }}
                accessibilityLabel={copy.home.checking(chains.length)}
              >
                {[0, 1, 2].map((key) => (
                  <Skeleton key={key} width="100%" height={theme.size['row-min']} radius="md" />
                ))}
              </View>
            ) : empty ? (
              <EmptyState
                mood="sleep"
                title={copy.home.emptyTitle}
                body={copy.home.emptyBody}
                actionLabel={copy.home.receive}
                onAction={onReceive}
                testID="home-empty"
              />
            ) : (
              rows.map((row) => (
                <Row
                  key={row.key}
                  variant="token"
                  title={row.displayName}
                  subtitle={row.chainName}
                  leading={<TokenAvatar symbol={row.symbol} network={row.chainName} />}
                  value={row.amount}
                  {...(row.fiat !== null
                    ? { subValue: row.fiat }
                    : mainnet
                      ? { subValue: copy.home.priceUnavailable }
                      : {})}
                  onPress={() => {
                    onOpenToken(row);
                  }}
                  testID={`token-${row.key}`}
                />
              ))
            )}

            {model.hidden.length > 0 ? (
              <>
                <Row
                  variant="navigation"
                  title={copy.home.hidden(model.hidden.length)}
                  expanded={showHidden}
                  subtitle={copy.home.hiddenSub}
                  control="chevron"
                  onPress={() => {
                    setShowHidden((value) => !value);
                  }}
                  testID="hidden-toggle"
                />
                {showHidden
                  ? model.hidden.map((row) => (
                      <Row
                        key={row.key}
                        variant="token"
                        title={row.displayName}
                        subtitle={
                          row.lookalikeOf === null
                            ? copy.home.notOnList
                            : copy.home.notTheReal(row.lookalikeOf)
                        }
                        leading={<TokenAvatar symbol={row.symbol} />}
                        onPress={() => {
                          setConfirming(row);
                        }}
                        testID={`hidden-${row.key}`}
                      />
                    ))
                  : null}
              </>
            ) : null}
          </>
        )}
      </ScrollView>

      <Sheet
        visible={confirming !== null}
        title={copy.home.showTokenTitle}
        onDismiss={() => {
          setConfirming(null);
        }}
        actions={
          <>
            <Button
              label={copy.home.showIt}
              variant="secondary"
              onPress={() => {
                if (confirming?.token !== undefined && confirming.token !== null) {
                  const { chainId, token } = confirming;
                  wallet.persona.set((data) => setTokenChoice(data, chainId, token, 'shown'));
                }
                setConfirming(null);
              }}
            />
            <Button
              label={copy.home.keepHidden}
              onPress={() => {
                setConfirming(null);
              }}
            />
          </>
        }
      >
        <AppText>{copy.home.showTokenBody}</AppText>
      </Sheet>
    </Screen>
  );
}

function Delta({ text, negative }: { text: string; negative: boolean }) {
  const color = negative ? theme.color.status.danger : theme.color.status.safe;
  return (
    <View style={styles.delta}>
      {/* The arrow says the direction too, so the colour is never the only signal. */}
      <Svg width={theme.space['2.5']} height={theme.space['2.5']} viewBox="0 0 10 10">
        <Path d={negative ? 'M0 2h10L5 9z' : 'M5 1l5 7H0z'} fill={color} />
      </Svg>
      <AppText variant="callout" style={{ color }}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    gap: theme.space['4'],
  },
  header: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  headerActions: { alignItems: 'center', flexDirection: 'row', gap: theme.space['1'] },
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
  hero: { gap: theme.space['2.5'] },
  meta: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2.5'] },
  delta: { alignItems: 'center', flexDirection: 'row', gap: theme.space['1'] },
  tiles: { flexDirection: 'row', gap: theme.space['2.5'] },
  notice: { paddingVertical: theme.space['1'] },
  chips: { gap: theme.space['2'] },
  skeletons: { gap: theme.space['3'] },
});

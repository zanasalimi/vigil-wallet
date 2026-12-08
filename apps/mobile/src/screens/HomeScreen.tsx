import { useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { IconButton } from '../components/IconButton';
import { ActionTile } from '../components/ActionTile';
import { haptic } from '../components/haptics';
import { Row } from '../components/Row';
import { SegmentedControl } from '../components/SegmentedControl';
import { Sheet } from '../components/Sheet';
import { Skeleton } from '../components/Skeleton';
import { TokenAvatar } from '../components/TokenAvatar';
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
import { ActivityList } from './ActivityList';
import { Screen } from './Screen';

export interface HomeScreenProps {
  account: WalletAccount;
  onSend: () => void;
  onReceive: () => void;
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
  const [tab, setTab] = useState<Tab>('tokens');
  const [networkFilter, setNetworkFilter] = useState<number | null>(null);
  const [showHidden, setShowHidden] = useState(false);
  const [confirming, setConfirming] = useState<HomeRow | null>(null);
  const now = wallet.nowMs();

  const rows = model.rows.filter((row) => networkFilter === null || row.chainId === networkFilter);
  const empty = model.loaded && model.rows.every((row) => row.balance === 0n);
  const mainnet = settings.mode === 'mainnet';
  const unreachable = model.unreachableChains;

  return (
    <Screen
      title={account.name}
      trailing={<IconButton icon="scan" label="Scan a code" onPress={onScan} testID="scan" />}
    >
      <ScrollView
        contentContainerStyle={styles.content}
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
        {backedUp ? null : (
          <Banner
            variant="backup"
            title={copy.backup.bannerTitle}
            message={copy.backup.bannerBody}
            actionLabel={copy.backup.bannerAction}
            onAction={onBackUp}
            testID="home-banner-backup"
          />
        )}
        {mainnet ? (
          <Banner
            variant="warning"
            title={copy.network.mainnetBannerTitle}
            message={copy.network.mainnetBannerBody}
          />
        ) : null}

        <View style={styles.hero} testID="home-balance">
          {!model.loaded ? (
            <Skeleton width={180} height={44} radius="md" />
          ) : model.hero.kind === 'native' ? (
            <>
              <AppText variant="display" accessibilityRole="header">
                {model.hero.text}
              </AppText>
              <AppText variant="footnote" color="secondary">
                {copy.home.testnetNote}
              </AppText>
            </>
          ) : (
            <>
              <AppText variant="display" accessibilityRole="header">
                {model.hero.total ?? copy.home.priceUnavailable}
              </AppText>
              {model.hero.delta !== null && model.hero.percent !== null ? (
                <AppText
                  variant="subhead"
                  color={model.hero.deltaNegative ? 'primary' : 'secondary'}
                >
                  {copy.home.delta(model.hero.delta, model.hero.percent)}
                </AppText>
              ) : null}
              {model.hero.unpriced > 0 && model.hero.total !== null ? (
                <AppText variant="footnote" color="secondary">
                  {copy.home.unpricedHoldings(model.hero.unpriced)}
                </AppText>
              ) : null}
            </>
          )}
          {model.oldestAtMs === null ? null : (
            <AppText variant="footnote" color="secondary">
              {status === 'offline'
                ? copy.home.offlineUpdated(formatUpdated(model.oldestAtMs, now))
                : copy.home.updated(formatUpdated(model.oldestAtMs, now))}
            </AppText>
          )}
          {status === 'offline' && model.oldestAtMs === null ? (
            <Badge variant="warning" label={copy.common.offline} />
          ) : null}
        </View>

        <View style={styles.tiles}>
          <ActionTile
            label="Send"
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
        </View>

        {unreachable.map((name) => (
          <AppText key={name} variant="footnote" color="secondary" style={styles.notice}>
            {copy.network.unreachable(
              name,
              model.oldestAtMs === null ? '' : formatUpdated(model.oldestAtMs, now),
            )}
          </AppText>
        ))}

        <SegmentedControl
          label="Home view"
          value={tab}
          onChange={setTab}
          options={[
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
              <View style={styles.skeletons} accessibilityLabel={copy.home.checking(chains.length)}>
                {[0, 1, 2].map((key) => (
                  <Skeleton key={key} width="100%" height={theme.size['row-min']} radius="md" />
                ))}
              </View>
            ) : empty ? (
              <EmptyState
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

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.size['tab-bar'] + theme.space['6'],
    gap: theme.space['4'],
  },
  hero: { gap: theme.space['1'], paddingTop: theme.space['4'] },
  tiles: { flexDirection: 'row', gap: theme.space['3'] },
  notice: { paddingVertical: theme.space['1'] },
  chips: { gap: theme.space['2'] },
  skeletons: { gap: theme.space['3'] },
});

import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ActionTile } from '../../components/ActionTile';
import { AppText } from '../../components/AppText';
import { Badge } from '../../components/Badge';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { ProgressLine } from '../../components/ProgressLine';
import { SegmentedControl } from '../../components/SegmentedControl';
import type { SlowOpPhase } from '../../components/slowOp';
import { VaultRowCard } from '../../components/VaultRowCard';
import { vaultAlertKey } from '../../alerts/state';
import { vaultTabCopy } from '../../copy/vaults';
import { IconButton } from '../../components/IconButton';
import { Screen } from '../../screens/Screen';
import { ScreenScroll } from '../../screens/ScreenScroll';
import { theme } from '../../theme';
import { formatCountdown } from '../../vaults/format';
import { formatBalance } from '../../money/amount';
import type { VaultNetwork, VaultsSnapshot, VaultSummary } from '../types';
import { AddVaultSheet } from './AddVaultSheet';
import { guardedRow, ownedRow } from './rows';
import { IosDelayNote } from './IosDelayNote';
import { TestModeNote } from './TestModeNote';
import { VaultIntro } from './VaultIntro';

const text = vaultTabCopy;
const noVaults: ReadonlySet<string> = new Set();

export type VaultTabStage =
  { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; snapshot: VaultsSnapshot };

export interface VaultTabViewProps {
  stage: VaultTabStage;
  /** The slow ladder of the load. */
  phase: SlowOpPhase;
  segment: 'owned' | 'guarded';
  ios: boolean;
  /** Unix seconds. */
  now: number;
  /** Vaults with an open alert, by `vaultAlertKey`: their rows never read as quiet. */
  alertedVaults?: ReadonlySet<string>;
  tabBarHeight?: number;
  onSegment: (segment: 'owned' | 'guarded') => void;
  onRetry: () => void;
  onCreate: () => void;
  onOpenOwned: (id: string) => void;
  onAddGuardian: (id: string, hours: number) => void;
  onOpenGuarded: (id: string) => void;
  onJoin: () => void;
  onGuardAgain: () => void;
  onAddExisting: () => void;
  onOpenNetworks: () => void;
}

const age = (now: number, then: number): string => {
  const seconds = Math.max(0, now - then);
  return seconds < 60 ? 'just now' : `${formatCountdown(seconds)} ago`;
};

/** The Vault tab: my vaults and the ones I guard, always visible, one component set for both. */
export function VaultTabView(props: VaultTabViewProps) {
  const { stage, segment } = props;
  const [adding, setAdding] = useState(false);
  const snapshot = stage.kind === 'ready' ? stage.snapshot : null;
  const waiting = snapshot?.guarded.reduce((sum, vault) => sum + vault.queue.length, 0) ?? 0;
  const test = snapshot?.network.test ?? true;
  const alerted = props.alertedVaults ?? noVaults;

  const showsBanner =
    snapshot !== null &&
    ((snapshot.offline && snapshot.checkedAt !== null) || snapshot.health === 'conversion-failed');
  // An empty wrapper would still take a gap of its own between the segment and the first card.
  const banners =
    snapshot === null || !showsBanner ? null : (
      <View testID="vault-banners" style={styles.banners}>
        {snapshot.offline && snapshot.checkedAt !== null ? (
          <Banner
            variant="info"
            title={text.offlineBanner.title}
            message={text.offlineBanner.message(age(props.now, snapshot.checkedAt))}
            testID="offline-banner"
          />
        ) : null}
        {snapshot.health === 'conversion-failed' ? (
          <Banner
            variant="warning"
            title={text.conversionFailed.title}
            message={text.conversionFailed.message}
            testID="conversion-banner"
          />
        ) : null}
      </View>
    );

  const loading = (
    <View style={styles.list} testID="vault-skeleton">
      <VaultRowCard
        name={undefined}
        role="owner"
        status=""
        statusIcon="vault"
        statusWord=""
        state="loading"
      />
      <VaultRowCard
        name={undefined}
        role="owner"
        status=""
        statusIcon="vault"
        statusWord=""
        state="loading"
      />
      <ProgressLine
        align="start"
        phase={props.phase}
        words={text.slow.explain}
        stuckWords={text.slow.stuck}
        actions={[{ label: text.slow.tryAgain, onPress: props.onRetry }]}
      />
    </View>
  );

  const ownedBody = (data: VaultsSnapshot) => {
    if (!data.network.test) {
      return <VaultIntro mainnet onStart={props.onCreate} onOpenNetworks={props.onOpenNetworks} />;
    }
    if (data.owned.length === 0) {
      return (
        <VaultIntro
          mainnet={false}
          onStart={props.onCreate}
          onAddExisting={props.onAddExisting}
          onOpenNetworks={props.onOpenNetworks}
        />
      );
    }
    const full = data.owned.length >= data.limits.owned;
    const mismatched = data.owned.some((vault) => vault.status === 'mismatch');
    return (
      <View style={styles.list}>
        {mismatched ? (
          <Banner
            variant="danger"
            title={text.dashboard.mismatchTitle}
            message={text.dashboard.mismatchBody}
            testID="vault-mismatch-banner"
          />
        ) : null}
        {data.owned.map((vault) => (
          <ListRow
            key={vault.id}
            vault={vault}
            changed={alerted.has(vaultAlertKey(vault.key.chainId, vault.key.safe))}
            owned
            network={data.network}
            now={props.now}
            onOpen={props.onOpenOwned}
            onAddGuardian={props.onAddGuardian}
          />
        ))}
        {mismatched ? (
          <View style={styles.blockedActions}>
            <View style={styles.tileRow}>
              <ActionTile
                label={text.dashboard.tiles.withdraw}
                icon="send"
                state="disabled"
                testID="tile-withdraw"
              />
              <ActionTile
                label={text.dashboard.tiles.receive}
                icon="receive"
                state="disabled"
                testID="tile-receive"
              />
              <ActionTile
                label={text.dashboard.tiles.topUp}
                icon="plus"
                state="disabled"
                testID="tile-top-up"
              />
            </View>
            <AppText variant="footnote" color="secondary">
              {text.dashboard.mismatchNote}
            </AppText>
          </View>
        ) : null}
        {full ? (
          <AppText variant="callout" color="secondary">
            {text.dashboard.limit(data.limits.owned)}
          </AppText>
        ) : null}
      </View>
    );
  };

  const guardedBody = (data: VaultsSnapshot) => {
    if (!data.network.test) {
      return <VaultIntro mainnet onStart={props.onJoin} onOpenNetworks={props.onOpenNetworks} />;
    }
    const full = data.guarded.length >= data.limits.guarded;
    const none = data.guarded.length === 0;
    return (
      <View style={styles.list}>
        {none ? (
          <EmptyState
            mood="sleep"
            title={text.guarding.emptyTitle}
            body={text.guarding.emptyBody}
            actionLabel={text.guarding.join}
            actionIcon="userAdd"
            actionVariant="primary"
            onAction={props.onJoin}
            testID="guarding-empty"
          />
        ) : (
          data.guarded.map((vault) => (
            <ListRow
              key={vault.id}
              vault={vault}
              changed={alerted.has(vaultAlertKey(vault.key.chainId, vault.key.safe))}
              owned={false}
              network={data.network}
              now={props.now}
              onOpen={props.onOpenGuarded}
            />
          ))
        )}
        {full ? (
          <AppText variant="callout" color="secondary">
            {text.guarding.limit(data.limits.guarded)}
          </AppText>
        ) : none ? null : (
          <Button label={text.guarding.join} variant="secondary" onPress={props.onJoin} />
        )}
        <Button label={text.guarding.guardAgain} variant="ghost" onPress={props.onGuardAgain} />
      </View>
    );
  };

  const body = (() => {
    if (stage.kind === 'loading') return loading;
    if (stage.kind === 'error') {
      return (
        <EmptyState
          mood="warn"
          title={text.loadError.title}
          body={text.loadError.body}
          actionLabel={text.slow.tryAgain}
          actionIcon="refresh"
          onAction={props.onRetry}
          testID="vault-error"
        />
      );
    }
    return (
      <View testID={`${segment}-section`} style={styles.list}>
        {segment === 'owned' ? ownedBody(stage.snapshot) : guardedBody(stage.snapshot)}
      </View>
    );
  })();

  return (
    <Screen
      title={text.title}
      heading="large"
      start={test ? <Badge variant="neutral" label={text.testMode} /> : null}
      trailing={
        <IconButton
          icon="plus"
          label={text.newVault}
          onPress={() => {
            setAdding(true);
          }}
          testID="vault-new"
        />
      }
    >
      <AddVaultSheet
        visible={adding}
        onDismiss={() => {
          setAdding(false);
        }}
        onCreate={props.onCreate}
        onAddExisting={props.onAddExisting}
      />
      <ScreenScroll
        {...(props.tabBarHeight === undefined ? {} : { tabBarHeight: props.tabBarHeight })}
      >
        <View style={styles.content}>
          <SegmentedControl
            label={text.segments.label}
            value={segment}
            onChange={props.onSegment}
            options={[
              { key: 'owned', label: text.segments.owned },
              {
                key: 'guarded',
                label: text.segments.guarded,
                count: waiting,
              },
            ]}
          />
          {banners}
          {body}
          {test && (stage.kind === 'error' || (snapshot !== null && segment === 'owned')) ? (
            <TestModeNote centered={stage.kind === 'error'} />
          ) : null}
          {props.ios && (snapshot !== null || stage.kind === 'error') ? (
            <IosDelayNote centered={stage.kind === 'error'} />
          ) : null}
        </View>
      </ScreenScroll>
    </Screen>
  );
}

function ListRow({
  vault,
  owned,
  network,
  now,
  changed,
  onOpen,
  onAddGuardian,
}: {
  vault: VaultSummary;
  changed: boolean;
  owned: boolean;
  network: VaultNetwork;
  now: number;
  onOpen: (id: string) => void;
  onAddGuardian?: (id: string, hours: number) => void;
}) {
  const look = owned ? ownedRow(vault, now, changed) : guardedRow(vault, changed);
  return (
    <VaultRowCard
      testID={`vault-${vault.id}`}
      name={vault.name}
      role={vault.role}
      status={look.status}
      statusIcon={look.statusIcon}
      statusWord={look.statusWord}
      waiting={look.waiting}
      {...(owned && vault.balance !== null
        ? {
            subtitle: text.networkLine(network.name),
            balance: `${formatBalance(vault.balance, network.decimals, network.symbol)} ${network.symbol}`,
            ...(vault.status !== 'no-guardian'
              ? {
                  guardian: text.dashboard.list.guardedBy(vault.peerName),
                  guardianAddress: vault.peerAddress,
                }
              : {}),
            ...(vault.status === 'no-guardian' && onAddGuardian !== undefined
              ? {
                  action: {
                    label: text.dashboard.addGuardian,
                    onPress: () => {
                      onAddGuardian(vault.id, vault.delayHours);
                    },
                  },
                }
              : {}),
          }
        : {})}
      onPress={() => {
        onOpen(vault.id);
      }}
    />
  );
}

const styles = StyleSheet.create({
  // The kit's 14 point rhythm between the segment, the cards and the note.
  content: { gap: theme.space['3.5'] },
  banners: { gap: theme.space['2'] },
  // The kit stacks cards 10 apart.
  list: { gap: theme.space['2.5'] },
  blockedActions: { gap: theme.space['3'], marginTop: theme.space['2'] },
  tileRow: { flexDirection: 'row', gap: theme.space['2.5'] },
  note: {
    alignItems: 'center',
    columnGap: theme.space['2'],
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  noteText: { flexShrink: 1 },
});

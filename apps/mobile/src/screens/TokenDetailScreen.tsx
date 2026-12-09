import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { PriceChart } from '../components/PriceChart';
import { Row } from '../components/Row';
import { Skeleton, SkeletonGroup } from '../components/Skeleton';
import { Toast } from '../components/Toast';
import { copy } from '../copy/copy';
import type { HomeRow } from '../home/model';
import { useActivity } from '../history/useActivity';
import { formatPercent, formatPrice } from '../money/amount';
import type { HistoryRange, PricePoint } from '../prices/prices';
import { setTokenChoice, tokenKey } from '../store/persona';
import { useStore } from '../store/store';
import { findListedToken } from '../tokens/lists';
import { theme } from '../theme';
import { useSettings, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { ActivityList } from './ActivityList';
import { Screen } from './Screen';

export interface TokenDetailScreenProps {
  account: WalletAccount;
  row: HomeRow;
  onBack: () => void;
  onSend: () => void;
  onReceive: () => void;
}

const ranges: readonly HistoryRange[] = ['hour', 'day', 'week', 'month', 'year'];

type ChartState =
  { kind: 'loading' } | { kind: 'ready'; points: readonly PricePoint[] } | { kind: 'empty' };

function useChart(row: HomeRow, range: HistoryRange, enabled: boolean): ChartState {
  const wallet = useWallet();
  const [state, setState] = useState<ChartState>({ kind: 'loading' });
  useEffect(() => {
    if (!enabled) return;
    const ticket = { live: true };
    setState({ kind: 'loading' });
    void wallet.priceClient
      .history({ chainId: row.chainId, token: row.token, range })
      .then((result) => {
        if (!ticket.live) return;
        setState(
          result.ok && result.history.points.length > 1
            ? { kind: 'ready', points: result.history.points }
            : { kind: 'empty' },
        );
      });
    return () => {
      ticket.live = false;
    };
  }, [enabled, range, row.chainId, row.token, wallet]);
  return state;
}

export function TokenDetailScreen({
  account,
  row,
  onBack,
  onSend,
  onReceive,
}: TokenDetailScreenProps) {
  const wallet = useWallet();
  const settings = useSettings();
  const mainnet = settings.mode === 'mainnet';
  const [range, setRange] = useState<HistoryRange>('day');
  const [copied, setCopied] = useState(false);
  const chart = useChart(row, range, mainnet);
  const activity = useActivity(account.address);
  const choices = useStore(wallet.persona, (data) => data.tokenChoices);
  const listed = row.token === null ? undefined : findListedToken(row.chainId, row.token);
  const hidden =
    row.token === null ? false : choices[tokenKey(row.chainId, row.token)] === 'hidden';
  const now = wallet.nowMs();

  const own = {
    ...activity,
    entries: activity.entries.filter(
      (entry) =>
        entry.chainId === row.chainId &&
        (row.token === null
          ? entry.token === null
          : entry.token?.toLowerCase() === row.token.toLowerCase()),
    ),
  };

  const first = chart.kind === 'ready' ? chart.points[0] : undefined;
  const last = chart.kind === 'ready' ? chart.points.at(-1) : undefined;

  return (
    <Screen title={row.displayName} onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        {mainnet ? (
          <>
            {last === undefined ? null : (
              <View>
                <AppText variant="display">{formatPrice(last.usdE18)}</AppText>
                {first === undefined ? null : (
                  <AppText variant="subhead" color="secondary">
                    {formatPercent(last.usdE18, first.usdE18)}
                  </AppText>
                )}
              </View>
            )}
            {chart.kind === 'loading' ? (
              <SkeletonGroup label={copy.common.loading}>
                <Skeleton width="100%" height={theme.size['chart-height']} radius="md" />
              </SkeletonGroup>
            ) : chart.kind === 'ready' ? (
              <PriceChart
                points={chart.points}
                label={copy.detail.chartLabel(row.symbol, copy.detail.ranges[range])}
              />
            ) : (
              <EmptyState title={copy.home.noPriceHistory} body="" testID="chart-empty" />
            )}
            <View
              style={styles.ranges}
              accessibilityRole="radiogroup"
              accessibilityLabel={copy.common.priceRange}
            >
              {ranges.map((entry) => (
                <Chip
                  key={entry}
                  label={copy.detail.ranges[entry]}
                  selected={entry === range}
                  onPress={() => {
                    setRange(entry);
                  }}
                />
              ))}
            </View>
          </>
        ) : (
          <AppText color="secondary">{copy.home.noPriceTestnet}</AppText>
        )}

        <View style={styles.actions}>
          <Button label="Send" onPress={onSend} />
          <Button variant="secondary" label={copy.home.receive} onPress={onReceive} />
        </View>

        <AppText variant="headline" accessibilityRole="header">
          {copy.detail.yourBalance}
        </AppText>
        <AppText variant="title-2">{`${row.amount} ${row.symbol}`}</AppText>
        {row.fiat === null ? null : <AppText color="secondary">{row.fiat}</AppText>}

        <AppText variant="headline" accessibilityRole="header">
          {copy.detail.transactions}
        </AppText>
        <ActivityList
          activity={own}
          nowMs={now}
          onOpen={() => undefined}
          onRetry={() => {
            void activity.refresh();
          }}
        />

        <AppText variant="headline" accessibilityRole="header">
          {copy.detail.about}
        </AppText>
        <AppText color="secondary">
          {listed === undefined
            ? row.token === null
              ? copy.home.onList(copy.detail.lists['vigil-testnet'])
              : copy.home.notOnList
            : copy.home.onList(copy.detail.lists[listed.source])}
        </AppText>
        {row.token === null ? null : (
          <Row
            variant="setting"
            title={copy.detail.copyContract}
            subtitle={row.token}
            control="chevron"
            onPress={() => {
              wallet.clipboard.remember(row.token ?? '');
              void wallet.platform.copyText(row.token ?? '').then(() => {
                setCopied(true);
              });
            }}
            testID="copy-contract"
          />
        )}
        {row.token === null ? null : (
          <Button
            variant="ghost"
            label={hidden ? copy.detail.showToken : copy.detail.hideToken}
            onPress={() => {
              const token = row.token;
              if (token === null) return;
              wallet.persona.set((data) =>
                setTokenChoice(data, row.chainId, token, hidden ? 'shown' : 'hidden'),
              );
            }}
          />
        )}
      </ScrollView>
      <Toast
        visible={copied}
        message={copy.detail.contractCopied}
        onDismiss={() => {
          setCopied(false);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
  ranges: { flexDirection: 'row', justifyContent: 'space-between' },
  actions: { gap: theme.space['3'] },
});

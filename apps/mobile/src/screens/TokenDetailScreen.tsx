import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { chartHeight, PriceChart } from '../components/PriceChart';
import { ProgressLine } from '../components/ProgressLine';
import { Row } from '../components/Row';
import { Skeleton, SkeletonGroup } from '../components/Skeleton';
import { slowOpTimeouts } from '../components/slowOp';
import { Toast } from '../components/Toast';
import { TokenAvatar } from '../components/TokenAvatar';
import { useSlowOp } from '../components/useSlowOp';
import { copy } from '../copy/copy';
import { tokenCopy } from '../copy/home';
import type { HomeRow } from '../home/model';
import { useLayout } from '../layout/useLayout';
import { formatPercent, formatPrice } from '../money/amount';
import { freshnessOf, priceFor, type HistoryRange, type PricePoint } from '../prices/prices';
import { setTokenChoice, tokenKey } from '../store/persona';
import { avatarLogos } from '../tokens/logos';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { TokenVisibilitySheet } from '../tokens/TokenVisibilitySheet';
import { findListedToken } from '../tokens/lists';
import { useSettings, useWallet } from '../wallet/context';
import { Screen } from './Screen';

const words = tokenCopy.detail;

export interface TokenDetailScreenProps {
  /** Undefined when the token is no longer in the list, which has its own screen. */
  row: HomeRow | undefined;
  /** True while the list is still loading, so a token that is merely late is not called missing. */
  loading?: boolean;
  onBack: () => void;
  onSend: () => void;
  onReceive: () => void;
  onHome: () => void;
}

const ranges: readonly HistoryRange[] = ['hour', 'day', 'week', 'month', 'year'];

type ChartState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; points: readonly PricePoint[] }
  | { kind: 'empty' }
  | { kind: 'error' };

function useChart(row: HomeRow, range: HistoryRange, enabled: boolean, attempt: number) {
  const wallet = useWallet();
  const [state, setState] = useState<ChartState>({ kind: enabled ? 'loading' : 'idle' });
  useEffect(() => {
    if (!enabled) {
      setState({ kind: 'idle' });
      return;
    }
    const ticket = { live: true };
    setState({ kind: 'loading' });
    void wallet.priceClient
      .history({ chainId: row.chainId, token: row.token, range })
      .then((result) => {
        if (!ticket.live) return;
        if (!result.ok) setState({ kind: 'error' });
        else if (result.history.points.length > 1)
          setState({ kind: 'ready', points: result.history.points });
        else setState({ kind: 'empty' });
      });
    return () => {
      ticket.live = false;
    };
  }, [enabled, range, row.chainId, row.token, wallet, attempt]);
  return state;
}

export function TokenDetailScreen({
  row,
  loading = false,
  onBack,
  onSend,
  onReceive,
  onHome,
}: TokenDetailScreenProps) {
  if (row === undefined && loading) {
    return (
      <Screen title={words.missingScreenTitle} onBack={onBack}>
        <View style={styles.content}>
          <SkeletonGroup label={copy.common.loading}>
            <Skeleton text="display" ratio={0.5} radius="md" />
          </SkeletonGroup>
          <Skeleton width="100%" height={chartHeight(false)} radius="md" />
        </View>
      </Screen>
    );
  }
  if (row === undefined) {
    return (
      <Screen title={words.missingScreenTitle} onBack={onBack}>
        <EmptyState
          mood="sleep"
          title={words.missingTitle}
          body={words.missingBody}
          actionLabel={words.backToHome}
          onAction={onHome}
          testID="token-missing"
        />
      </Screen>
    );
  }
  return <TokenDetail row={row} onBack={onBack} onSend={onSend} onReceive={onReceive} />;
}

interface TokenDetailProps {
  row: HomeRow;
  onBack: () => void;
  onSend: () => void;
  onReceive: () => void;
}

function TokenDetail({ row, onBack, onSend, onReceive }: TokenDetailProps) {
  const wallet = useWallet();
  const settings = useSettings();
  const { compactHeight } = useLayout();
  const mainnet = settings.mode === 'mainnet';
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const prices = useStore(wallet.prices, (value) => value);
  const choices = useStore(wallet.persona, (data) => data.tokenChoices);
  const [range, setRange] = useState<HistoryRange>('day');
  const [attempt, setAttempt] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState<'show' | 'hide' | null>(null);
  const chart = useChart(row, range, mainnet && !offline, attempt);
  const phase = useSlowOp({
    running: chart.kind === 'loading',
    timeoutMs: slowOpTimeouts.standard,
    attempt,
  });
  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const listed = row.token === null ? undefined : findListedToken(row.chainId, row.token);
  const unlisted = row.token !== null && !row.listed;
  const hidden =
    row.token === null ? false : choices[tokenKey(row.chainId, row.token)] === 'hidden';
  const now = wallet.nowMs();
  const none = row.balance === 0n;
  const cached = prices === null ? undefined : priceFor(prices, row.chainId, row.token);
  const cachedUsable =
    prices !== null && cached !== undefined && freshnessOf(prices.asOfMs, now) !== 'unavailable';
  const timedOut = chart.kind === 'loading' && phase === 'timeout';
  const failed = chart.kind === 'error' || timedOut;

  const first = chart.kind === 'ready' ? chart.points[0] : undefined;
  const last = chart.kind === 'ready' ? chart.points.at(-1) : undefined;
  const sendReason = none ? words.noBalance(row.symbol) : offline ? words.offlineSend : undefined;

  const choose = (choice: 'shown' | 'hidden') => {
    const { token } = row;
    if (token === null) return;
    wallet.persona.set((data) => setTokenChoice(data, row.chainId, token, choice));
    setConfirming(null);
  };

  return (
    <Screen
      title={row.displayName}
      onBack={onBack}
      footer={
        <View style={styles.footer}>
          <View style={styles.footerButton}>
            <Button
              label={words.send}
              onPress={onSend}
              state={sendReason === undefined ? 'default' : 'disabled'}
              {...(sendReason === undefined ? {} : { reason: sendReason })}
            />
          </View>
          <View style={styles.footerButton}>
            <Button variant="secondary" label={words.receive} onPress={onReceive} />
          </View>
        </View>
      }
    >
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.title}>
          <TokenAvatar symbol={row.symbol} {...avatarLogos(row.chainId, row.token, row.symbol)} />
          <View style={styles.titleText}>
            <AppText variant="title-3">{row.displayName}</AppText>
            <AppText variant="callout" color="secondary">
              {row.chainName}
            </AppText>
          </View>
        </View>

        {unlisted ? (
          <Banner variant="warning" title={words.unlistedTitle} message={words.unlistedBody} />
        ) : null}

        {hidden ? (
          <View style={styles.hidden}>
            <AppText color="secondary">{words.hiddenLine}</AppText>
            <Button
              variant="secondary"
              label={words.showOnHome}
              onPress={() => {
                if (unlisted) setConfirming('show');
                else choose('shown');
              }}
            />
          </View>
        ) : null}

        {mainnet ? (
          <View style={styles.price}>
            {offline ? (
              cachedUsable ? (
                <>
                  <AppText variant="display">{formatPrice(cached.usdE18)}</AppText>
                  <AppText variant="footnote" color="secondary">
                    {words.priceAge(formatUpdated(prices.asOfMs, now))}
                  </AppText>
                </>
              ) : null
            ) : last === undefined ? (
              chart.kind === 'loading' && !timedOut ? (
                <SkeletonGroup label={copy.common.loading}>
                  <Skeleton text="display" ratio={0.5} radius="md" />
                </SkeletonGroup>
              ) : null
            ) : (
              <>
                <AppText variant="display">{formatPrice(last.usdE18)}</AppText>
                {first === undefined ? null : (
                  <AppText variant="subhead" color="secondary">
                    {formatPercent(last.usdE18, first.usdE18)}
                  </AppText>
                )}
              </>
            )}
            {offline ? null : chart.kind === 'loading' && !timedOut ? (
              <SkeletonGroup label={copy.common.loading}>
                <Skeleton width="100%" height={chartHeight(compactHeight)} radius="md" />
              </SkeletonGroup>
            ) : chart.kind === 'ready' ? (
              <PriceChart
                points={chart.points}
                compact={compactHeight}
                label={words.chartLabel(row.symbol, words.ranges[range])}
              />
            ) : chart.kind === 'empty' ? (
              <AppText color="secondary" testID="chart-empty">
                {words.noHistory}
              </AppText>
            ) : failed ? (
              <View style={styles.error}>
                <AppText color="secondary">{words.priceError}</AppText>
                <Button variant="secondary" label={words.tryAgain} onPress={retry} />
              </View>
            ) : null}
            <ProgressLine
              phase={phase}
              words={words.priceSlow}
              stuckWords={words.priceStuck}
              actions={[{ label: words.tryAgain, onPress: retry }]}
            />
            {offline || chart.kind !== 'ready' ? null : (
              <View
                style={styles.ranges}
                accessibilityRole="radiogroup"
                accessibilityLabel={words.priceRange}
              >
                {ranges.map((entry) => (
                  <Chip
                    key={entry}
                    label={words.ranges[entry]}
                    selected={entry === range}
                    onPress={() => {
                      setRange(entry);
                    }}
                  />
                ))}
              </View>
            )}
          </View>
        ) : (
          <AppText color="secondary">{words.noPrice}</AppText>
        )}

        <View style={styles.card}>
          <AppText variant="subhead" color="secondary">
            {words.balance}
          </AppText>
          <AppText variant="title-2">{`${row.amount} ${row.symbol}`}</AppText>
          {row.fiat === null ? null : <AppText color="secondary">{row.fiat}</AppText>}
          {none ? <AppText color="secondary">{words.noBalance(row.symbol)}</AppText> : null}
        </View>

        <View>
          <Row
            variant="navigation"
            title={words.details}
            expanded={detailsOpen}
            control="chevron"
            onPress={() => {
              setDetailsOpen((value) => !value);
            }}
            testID="token-details"
          />
          {detailsOpen ? (
            <View>
              <Row variant="setting" title={words.network} subtitle={row.chainName} />
              {row.token === null ? null : (
                <Row
                  variant="setting"
                  title={words.contract}
                  subtitle={row.token}
                  control="chevron"
                  onPress={() => {
                    const { token } = row;
                    if (token === null) return;
                    wallet.clipboard.remember(token);
                    void wallet.platform.copyText(token).then(() => {
                      setCopied(true);
                    });
                  }}
                  testID="copy-contract"
                />
              )}
              <Row
                variant="setting"
                title={words.listStatus}
                subtitle={
                  listed !== undefined
                    ? words.listed(words.lists[listed.source])
                    : row.token === null
                      ? words.listed(words.lists['vigil-testnet'])
                      : words.notListed
                }
              />
            </View>
          ) : null}
        </View>

        {row.token === null || hidden ? null : (
          <Button
            variant="ghost"
            label={unlisted ? words.hideAgain : words.hideToken}
            onPress={() => {
              setConfirming('hide');
            }}
          />
        )}
      </ScrollView>

      <TokenVisibilitySheet
        visible={confirming !== null}
        mode={confirming ?? 'show'}
        symbol={row.symbol}
        onConfirm={() => {
          choose(confirming === 'hide' ? 'hidden' : 'shown');
        }}
        onDismiss={() => {
          setConfirming(null);
        }}
      />
      <Toast
        visible={copied}
        message={words.contractCopied}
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
  title: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  titleText: { flex: 1 },
  price: { gap: theme.space['2.5'] },
  error: { gap: theme.space['2.5'] },
  ranges: { flexDirection: 'row', justifyContent: 'space-between' },
  hidden: { gap: theme.space['2.5'] },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    gap: theme.space['1'],
    padding: theme.space['4'],
  },
  footer: {
    flexDirection: 'row',
    gap: theme.space['3'],
    paddingHorizontal: theme.space['screen-gutter'],
  },
  footerButton: { flex: 1 },
});

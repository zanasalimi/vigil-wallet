import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { ActionTile } from '../components/ActionTile';
import { AppText } from '../components/AppText';
import { Badge } from '../components/Badge';
import { BalanceText } from '../components/BalanceText';
import { Banner } from '../components/Banner';
import { Button, type ButtonVariant } from '../components/Button';
import { Icon, type IconName } from '../components/Icon';
import { IconButton } from '../components/IconButton';
import { IconPlate } from '../components/IconPlate';
import { chartHeight, PriceChart } from '../components/PriceChart';
import { PriceDelta } from '../components/PriceDelta';
import { ProgressLine } from '../components/ProgressLine';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { SegmentedControl } from '../components/SegmentedControl';
import { Skeleton, SkeletonGroup } from '../components/Skeleton';
import { slowOpTimeouts } from '../components/slowOp';
import { Toast } from '../components/Toast';
import { TokenAvatar } from '../components/TokenAvatar';
import { TokenStats } from '../components/TokenStats';
import { useSlowOp } from '../components/useSlowOp';
import { copy } from '../copy/copy';
import { tokenCopy } from '../copy/home';
import { tokenDetailCopy } from '../copy/tokenDetail';
import type { HomeRow } from '../home/model';
import { useLayout } from '../layout/useLayout';
import { formatPercent, formatPrice } from '../money/amount';
import { freshnessOf, priceFor, type HistoryRange, type PricePoint } from '../prices/prices';
import {
  removeDiscovered,
  setTokenChoice,
  toggleStar,
  tokenKey,
  type DiscoveredToken,
} from '../store/persona';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { findListedToken } from '../tokens/lists';
import { avatarLogos } from '../tokens/logos';
import { useSettings, useWallet } from '../wallet/context';
import { Screen } from './Screen';

const words = tokenCopy.detail;
const kit = tokenDetailCopy;

export interface TokenDetailScreenProps {
  /** Undefined when the token is no longer in the list, which has its own screen. */
  row: HomeRow | undefined;
  /** True while the list is still loading, so a token that is merely late is not called missing. */
  loading?: boolean;
  onBack: () => void;
  onSend: () => void;
  onReceive: () => void;
  onApprovals: () => void;
  onHistory: () => void;
  onHome: () => void;
  /** Why this screen cannot send or receive, for a vault or a watched wallet. The buttons are off while it is set. */
  blocked?: string;
  /** A vault holds no approvals, so the tile is off; a watched wallet still reads its own. */
  noApprovals?: boolean;
}

const ranges: readonly HistoryRange[] = ['hour', 'day', 'week', 'month', 'year'];
// What the high and low of the shown range are called, as short as the kit's "24h".
const spans: Readonly<Record<HistoryRange, string>> = {
  hour: '1h',
  day: '24h',
  week: '7d',
  month: '30d',
  year: '1y',
};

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

/** The size of a move with no sign: the arrow beside it says which way. */
function unsigned(text: string): string {
  return text.replace(/^[+\u2212-]/, '');
}

export function TokenDetailScreen(props: TokenDetailScreenProps) {
  // The toast outlives the page it was raised on: removing a token ends on the missing page.
  const [toast, setToast] = useState<string | null>(null);
  const [lastToast, setLastToast] = useState('');
  const notify = useCallback((message: string) => {
    setLastToast(message);
    setToast(message);
  }, []);
  return (
    <>
      <Content {...props} notify={notify} />
      <Toast
        visible={toast !== null}
        message={toast ?? lastToast}
        onDismiss={() => {
          setToast(null);
        }}
      />
    </>
  );
}

type ContentProps = TokenDetailScreenProps & { notify: (message: string) => void };

function Content({ row, loading = false, notify, ...actions }: ContentProps) {
  const { onBack, onHome } = actions;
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
        <View style={styles.missing} testID="token-missing">
          <IconPlate icon="help" />
          <AppText variant="title-2" style={styles.centred}>
            {kit.missing.title}
          </AppText>
          <AppText color="secondary" style={styles.centred}>
            {kit.missing.body}
          </AppText>
          <View style={styles.missingAction}>
            <Button label={kit.missing.back} onPress={onHome} />
          </View>
        </View>
      </Screen>
    );
  }
  return <TokenDetail row={row} notify={notify} {...actions} />;
}

interface TokenDetailProps {
  row: HomeRow;
  notify: (message: string) => void;
  onBack: () => void;
  onSend: () => void;
  onReceive: () => void;
  onApprovals: () => void;
  onHistory: () => void;
  blocked?: string;
  noApprovals?: boolean;
}

function TokenDetail({
  row,
  notify,
  onBack,
  onSend,
  onReceive,
  onApprovals,
  onHistory,
  blocked,
  noApprovals = false,
}: TokenDetailProps) {
  const wallet = useWallet();
  const settings = useSettings();
  const { compactHeight } = useLayout();
  const mainnet = settings.mode === 'mainnet';
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const prices = useStore(wallet.prices, (value) => value);
  const choices = useStore(wallet.persona, (data) => data.tokenChoices);
  const discovered = useStore(wallet.persona, (data) => data.discovered);
  const starred = useStore(wallet.persona, (data) => data.starred);
  const [range, setRange] = useState<HistoryRange>('day');
  const [scrubbed, setScrubbed] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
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
  const key = row.token === null ? null : tokenKey(row.chainId, row.token);
  const choice = key === null ? undefined : choices[key];
  const hidden = choice === 'hidden';
  const entry: DiscoveredToken | undefined =
    key === null
      ? undefined
      : discovered.find((item) => tokenKey(item.chainId, item.address) === key);
  const addedBy = hidden && row.balance === 0n ? entry?.addedBy : undefined;
  const none = row.balance === 0n;
  const now = wallet.nowMs();
  const cached = prices === null ? undefined : priceFor(prices, row.chainId, row.token);
  const cachedUsable =
    prices !== null && cached !== undefined && freshnessOf(prices.asOfMs, now) !== 'unavailable';
  const timedOut = chart.kind === 'loading' && phase === 'timeout';
  const failed = chart.kind === 'error' || timedOut;
  const starredNow = starred.includes(tokenKey(row.chainId, row.token ?? 'native'));

  // A token you hold gets the full page. On a test network it has no price, so only the chart and
  // the price above it give way to a note; the balance, actions and stats stay. The states the
  // design draws as a small page (unlisted, hidden, added by an app, none held, offline) share one layout.
  const full = !offline && !unlisted && !hidden && !none;

  const choose = (next: 'shown' | 'hidden') => {
    const { token } = row;
    if (token === null) return;
    wallet.persona.set((data) => setTokenChoice(data, row.chainId, token, next));
    notify(next === 'hidden' ? kit.hidden.toast(row.symbol) : kit.hidden.shownToast(row.symbol));
  };
  const remove = () => {
    const { token } = row;
    if (token === null) return;
    wallet.persona.set((data) => removeDiscovered(data, row.chainId, token));
    notify(kit.added.removedToast(row.symbol));
  };

  const star = (
    <IconButton
      icon="star"
      label={starredNow ? kit.unstar : kit.star}
      onPress={() => {
        wallet.persona.set((data) => toggleStar(data, row.chainId, row.token));
      }}
      testID="token-star"
    />
  );
  const logo = (size: 'bar' | 'hero') => (
    <TokenAvatar
      symbol={row.symbol}
      size={size}
      {...avatarLogos(row.chainId, row.token, row.symbol)}
    />
  );

  const details =
    row.token === null ? null : (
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
                  notify(words.contractCopied);
                });
              }}
              testID="copy-contract"
            />
            <Row
              variant="setting"
              title={words.listStatus}
              subtitle={
                listed === undefined ? words.notListed : words.listed(words.lists[listed.source])
              }
            />
          </View>
        ) : null}
      </View>
    );

  if (!full) {
    const aged = prices === null ? '' : formatUpdated(prices.asOfMs, now);
    const offlineFiat = offline && mainnet && cachedUsable ? row.fiat : null;
    const priceKnown = offlineFiat !== null;
    const sub =
      addedBy !== undefined
        ? kit.added.sub(addedBy.app, formatUpdated(addedBy.atMs, now))
        : priceKnown
          ? kit.offline.price(offlineFiat, aged)
          : unlisted
            ? kit.unlisted.price
            : (row.fiat ?? words.noPrice);
    const banner: ReactNode =
      addedBy !== undefined ? (
        <Banner
          variant="info"
          icon="link"
          title={kit.added.bannerTitle(addedBy.app)}
          message={kit.added.bannerBody}
        />
      ) : hidden ? (
        <Banner
          variant="info"
          icon="eyeOff"
          title={kit.hidden.bannerTitle}
          message={kit.hidden.bannerBody}
        />
      ) : unlisted ? (
        <Banner
          variant="warning"
          title={kit.unlisted.bannerTitle}
          message={kit.unlisted.bannerBody}
        />
      ) : offline ? (
        <Banner
          variant="info"
          icon="wifiOff"
          title={kit.offline.bannerTitle}
          message={kit.offline.bannerBody(aged === '' ? 'a while ago' : aged)}
        />
      ) : null;
    const buttons: ReactNode =
      addedBy !== undefined ? (
        <>
          <PageButton
            label={kit.showOnHome}
            icon="eye"
            onPress={() => {
              choose('shown');
            }}
          />
          <PageButton
            label={kit.added.remove}
            icon="delete"
            variant="destructive-soft"
            onPress={remove}
          />
        </>
      ) : hidden ? (
        <>
          <PageButton
            label={kit.showOnHome}
            icon="eye"
            variant="primary"
            onPress={() => {
              choose('shown');
            }}
          />
          <PageButton
            label={kit.send}
            icon="send"
            disabled={blocked !== undefined}
            onPress={onSend}
          />
        </>
      ) : none && !offline ? (
        <PageButton
          label={kit.receive}
          icon="receive"
          variant="primary"
          disabled={blocked !== undefined}
          onPress={onReceive}
        />
      ) : (
        <>
          {unlisted ? (
            <PageButton
              label={choice === 'shown' ? kit.hideAgain : kit.hide}
              icon="eyeOff"
              onPress={() => {
                choose('hidden');
              }}
            />
          ) : null}
          <PageButton
            label={kit.send}
            icon="send"
            variant={unlisted || offline ? 'secondary' : 'primary'}
            disabled={none || offline || blocked !== undefined}
            onPress={onSend}
          />
          {unlisted ? null : (
            <PageButton
              label={kit.receive}
              icon="receive"
              disabled={blocked !== undefined}
              onPress={onReceive}
            />
          )}
        </>
      );
    return (
      <Screen title={row.symbol} onBack={onBack} trailing={star}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.content}
        >
          <View style={styles.head}>
            {logo('hero')}
            <AppText variant="headline">
              {none && !unlisted && !hidden
                ? kit.onNetwork(row.displayName, row.chainName)
                : row.displayName}
            </AppText>
            {unlisted && !hidden ? <Badge variant="warning" label={kit.unlisted.badge} /> : null}
            {hidden ? <Badge variant="neutral" icon="eyeOff" label={kit.hidden.badge} /> : null}
            <AppText variant="token-amount" style={styles.amount}>
              {`${row.amount} ${row.symbol}`}
            </AppText>
            <AppText
              variant="message"
              color="secondary"
              style={priceKnown ? { color: theme.color.status['warning-text'] } : null}
            >
              {sub}
            </AppText>
          </View>
          {banner === null ? null : <View style={styles.banner}>{banner}</View>}
          {none && !offline && !hidden && !unlisted ? (
            <View style={styles.zero}>
              <AppText variant="headline" style={styles.centred}>
                {kit.zero.title(row.symbol, row.chainName)}
              </AppText>
              <AppText color="secondary" style={styles.centred}>
                {kit.zero.body}
              </AppText>
            </View>
          ) : null}
          <View style={styles.buttons}>{buttons}</View>
          {blocked === undefined ? null : (
            <AppText variant="footnote" color="secondary" testID="token-blocked">
              {blocked}
            </AppText>
          )}
          {details}
        </ScrollView>
      </Screen>
    );
  }

  const first = chart.kind === 'ready' ? chart.points[0] : undefined;
  const last = chart.kind === 'ready' ? chart.points.at(-1) : undefined;
  const shown = chart.kind === 'ready' && scrubbed !== null ? chart.points[scrubbed] : last;
  const move = first === undefined || shown === undefined ? null : shown.usdE18 - first.usdE18;
  const moveText =
    first === undefined || shown === undefined || move === null
      ? ''
      : `${formatPrice(move < 0n ? -move : move)} (${unsigned(formatPercent(shown.usdE18, first.usdE18))})`;
  const falling = move !== null && move < 0n;
  const when = scrubbed === null ? kit.today[range] : '';
  const highs =
    chart.kind === 'ready'
      ? chart.points.reduce(
          (found, point) => ({
            high: point.usdE18 > found.high ? point.usdE18 : found.high,
            low: point.usdE18 < found.low ? point.usdE18 : found.low,
          }),
          { high: chart.points[0]?.usdE18 ?? 0n, low: chart.points[0]?.usdE18 ?? 0n },
        )
      : null;

  return (
    <Screen
      title={row.displayName}
      onBack={onBack}
      titleNode={
        <View style={styles.barTitle}>
          {logo('bar')}
          <AppText variant="headline" numberOfLines={1}>
            {row.displayName}
          </AppText>
        </View>
      }
      trailing={star}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <View style={styles.price}>
          {!mainnet ? (
            <AppText
              variant="message"
              color="secondary"
              style={styles.centred}
              testID="token-no-price"
            >
              {words.noPrice}
            </AppText>
          ) : shown === undefined ? (
            chart.kind === 'loading' && !timedOut ? (
              <SkeletonGroup label={copy.common.loading}>
                <Skeleton text="display-lg" ratio={0.5} radius="md" />
              </SkeletonGroup>
            ) : cached !== undefined && cachedUsable ? (
              <BalanceText text={formatPrice(cached.usdE18)} />
            ) : null
          ) : (
            <BalanceText text={formatPrice(shown.usdE18)} animated />
          )}
          {move === null ? null : (
            <PriceDelta
              text={moveText}
              negative={falling}
              when={when}
              label={`${falling ? 'Down' : 'Up'} ${moveText} ${when}`.trim()}
            />
          )}
        </View>

        {mainnet ? (
          <View style={styles.chart}>
            {chart.kind === 'loading' && !timedOut ? (
              <SkeletonGroup label={copy.common.loading}>
                <Skeleton width="100%" height={chartHeight(compactHeight)} radius="md" />
              </SkeletonGroup>
            ) : chart.kind === 'ready' ? (
              <PriceChart
                points={chart.points}
                compact={compactHeight}
                label={words.chartLabel(row.symbol, words.ranges[range])}
                onScrub={setScrubbed}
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
          </View>
        ) : null}

        {mainnet ? (
          <SegmentedControl
            tone="dark"
            label={words.priceRange}
            value={range}
            onChange={setRange}
            options={ranges.map((entryRange) => ({
              key: entryRange,
              label: words.ranges[entryRange],
            }))}
            testID="token-range"
          />
        ) : null}

        <View style={styles.balance}>
          <AppText variant="caption" color="tertiary">
            {kit.yourBalance}
          </AppText>
          <AppText variant="title-2">{`${row.amount} ${row.symbol}`}</AppText>
          {row.fiat === null ? null : <AppText color="secondary">{row.fiat}</AppText>}
        </View>

        <View style={styles.tiles}>
          <ActionTile
            label={kit.send}
            icon="send"
            state={blocked === undefined ? 'default' : 'disabled'}
            onPress={onSend}
            testID="tile-send"
          />
          <ActionTile
            label={kit.receive}
            icon="receive"
            state={blocked === undefined ? 'default' : 'disabled'}
            onPress={onReceive}
            testID="tile-receive"
          />
          <ActionTile
            label={kit.approvals}
            icon="approvals"
            variant="primary"
            state={noApprovals ? 'disabled' : 'default'}
            onPress={onApprovals}
            testID="tile-approvals"
          />
          <ActionTile
            label={kit.history}
            icon="history"
            onPress={onHistory}
            testID="tile-history"
          />
        </View>
        {blocked === undefined ? null : (
          <AppText variant="footnote" color="secondary" testID="token-blocked">
            {blocked}
          </AppText>
        )}

        {/* Without a chart there is no stat with a value, and a grid of dashes says nothing. */}
        {highs === null ? null : (
          <View>
            <SectionHeader title={kit.statsHeading} />
            <TokenStats
              stats={[
                { label: kit.stats.marketCap, value: kit.stats.unavailable },
                { label: kit.stats.volume24h, value: kit.stats.unavailable },
                { label: kit.stats.circulating, value: kit.stats.unavailable },
                { label: kit.stats.allTimeHigh, value: kit.stats.unavailable },
                { label: `${spans[range]} high`, value: formatPrice(highs.high) },
                { label: `${spans[range]} low`, value: formatPrice(highs.low) },
              ]}
            />
          </View>
        )}

        {details}
      </ScrollView>
    </Screen>
  );
}

interface PageButtonProps {
  label: string;
  icon: IconName;
  onPress: () => void;
  variant?: Extract<ButtonVariant, 'primary' | 'secondary' | 'destructive-soft'>;
  disabled?: boolean;
}

/** One of the equal-width buttons under a token's small page. */
function PageButton({
  label,
  icon,
  onPress,
  variant = 'secondary',
  disabled = false,
}: PageButtonProps) {
  return (
    <View style={styles.pageButton}>
      <Button
        label={label}
        size="md"
        width="fill"
        variant={variant}
        state={disabled ? 'disabled' : 'default'}
        icon={
          <Icon
            name={icon}
            size={theme.size['icon-sm']}
            color={variant === 'primary' ? theme.color.text.inverse : theme.color.text.primary}
          />
        }
        onPress={onPress}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['8'],
    gap: theme.space['4'],
  },
  barTitle: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  price: { gap: theme.space['2'], marginTop: theme.space['3'] },
  chart: { marginTop: theme.space['6'] },
  error: { gap: theme.space['2.5'] },
  balance: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    gap: theme.space['1.5'],
    paddingHorizontal: theme.space['4.5'],
    paddingVertical: theme.space['4'],
  },
  tiles: { flexDirection: 'row', gap: theme.space['2.5'] },
  head: { alignItems: 'center', gap: theme.space['2'], marginTop: theme.space['2.5'] },
  amount: { fontVariant: ['tabular-nums'] },
  banner: { marginTop: theme.space['1'] },
  zero: { alignItems: 'center', gap: theme.space['2'], paddingTop: theme.space['1'] },
  buttons: { flexDirection: 'row', gap: theme.space['2'] },
  pageButton: { flex: 1 },
  centred: { textAlign: 'center' },
  missing: {
    alignItems: 'center',
    flex: 1,
    gap: theme.space['3'],
    paddingHorizontal: theme.space['screen-gutter'],
    paddingTop: theme.space['8'],
  },
  missingAction: { alignSelf: 'stretch', marginTop: 'auto', paddingBottom: theme.space['4'] },
});

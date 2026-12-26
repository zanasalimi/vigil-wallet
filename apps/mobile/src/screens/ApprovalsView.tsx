import { memo, useCallback, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import type { ApprovalsState, ChainView, Notice } from '../approvals/controller';
import {
  ageText,
  amountText,
  badgeCopy,
  compareRows,
  filterRows,
  isUnlimited,
  shortAddress,
  unverifiedTokenFlag,
  type ApprovalFilter,
  type ApprovalRow,
} from '../approvals/rows';
import type { Alert } from '../alerts/types';
import { alertForRow } from '../approvals/alertForRow';
import { ApprovalLogo, approvalFlag } from '../approvals/ApprovalLogo';
import { spenderName } from '../approvals/spenderName';
import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { walletCopy } from '../copy/wallets';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { GuardPill, type GuardPillTone } from '../components/GuardPill';
import { IconButton } from '../components/IconButton';
import { EmptyState } from '../components/EmptyState';
import { ProgressLine } from '../components/ProgressLine';
import { Row } from '../components/Row';
import { SegmentedControl } from '../components/SegmentedControl';
import { Sheet } from '../components/Sheet';
import { Skeleton } from '../components/Skeleton';
import { Spinner } from '../components/Spinner';
import { WalletTitleChip } from '../components/WalletTitleChip';
import type { WalletChipProps } from '../components/WalletChip';
import { Toast } from '../components/Toast';
import { avatarLogos } from '../tokens/logos';
import { TokenAvatar } from '../components/TokenAvatar';
import { slowOpTimeouts } from '../components/slowOp';
import { useSlowOp } from '../components/useSlowOp';
import { chainById, nativeInfo } from '../chains/chains';
import { approvalsCopy } from '../copy/approvals';
import { copy } from '../copy/copy';
import { protectionCopy } from '../copy/protection';
import { alertsCopy } from '../copy/alerts';
import { formatTokenDetail } from '../money/amount';
import { reasonText } from '../signing/reasons';
import { theme } from '../theme';
import { formatAbsolute, formatUpdated } from '../time/time';
import { Screen } from './Screen';
import { ScreenList } from './ScreenList';

export interface ApprovalsViewProps {
  state: ApprovalsState;
  nowMs: number;
  watchOnly: boolean;
  /** Opens the native signing sheet for this row's revoke. */
  onRevoke: (row: ApprovalRow) => void;
  onRetry: (chainId: number) => void;
  onDismissNotice: () => void;
  refreshing: boolean;
  onRefresh: () => void;
  /** Alerts still open; a row about one of these opens the alert's page instead of the sheet. */
  alerts?: readonly Alert[];
  onOpenAlert?: (key: string) => void;
  bottomClearance?: number;
  /** The wallet the list belongs to, named under the title. */
  wallet?: WalletChipProps;
}

const staleAfterMs = 24 * 3_600_000;
const filterOptions = [
  { key: 'all', label: copy.approvals.filters.all },
  { key: 'risky', label: copy.approvals.filters.risky },
  { key: 'unlimited', label: copy.approvals.filters.unlimited },
] as const;

function revokedText(notice: Extract<Notice, { kind: 'revoked' }>): string {
  const spender = shortAddress(notice.spender);
  if (notice.permits === 'cancelled') {
    return copy.approvals.revokedPermitsEnded(spender, notice.symbol);
  }
  if (notice.permits === 'not-cancelled') {
    return copy.approvals.revokedPermitsLeft(spender, notice.symbol);
  }
  return copy.approvals.revokedToast(spender, notice.symbol);
}

export function noticeText(notice: Notice): string {
  switch (notice.kind) {
    case 'revoked':
      return revokedText(notice);
    case 'limited':
      return alertsCopy.unlimited.toastLine(
        shortAddress(notice.spender),
        notice.decimals === null
          ? notice.symbol
          : `${formatTokenDetail(notice.amount, notice.decimals)} ${notice.symbol}`,
      );
    case 'limit-failed':
      return alertsCopy.unlimited.failed.body;
    case 'revoke-failed':
      return copy.approvals.revokeFailed;
    case 'not-revocable':
      return copy.approvals.notRevocable;
    case 'sources-disagree':
      return copy.network.sourcesDisagreeBlocked;
    case 'revoke-offline':
      return approvalsCopy.offlineReason;
    case 'short-of-fee': {
      const chain = chainById(notice.chainId);
      const native = nativeInfo(chain);
      return copy.approvals.shortOfFee(
        `${formatTokenDetail(notice.shortfall, native.decimals)} ${native.symbol}`,
        chain.name,
      );
    }
  }
}

/** The words for an app: its name only when the app itself knows it, never what the app claims. */
function nameOf(row: Pick<ApprovalRow, 'spender' | 'chainId'>): string {
  return spenderName(row.spender, row.chainId) ?? shortAddress(row.spender);
}

function chainOf(state: ApprovalsState, row: ApprovalRow): ChainView | undefined {
  return state.chains.find((chain) => chain.chainId === row.chainId);
}

function namesOf(chains: readonly ChainView[]): string {
  return chains.length > 2
    ? `${String(chains.length)} networks`
    : joinNames(chains.map((chain) => chain.name));
}

function joinNames(names: readonly string[]): string {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`;
}

function staleWhen(ms: number, nowMs: number): string {
  return nowMs - ms >= staleAfterMs ? formatAbsolute(ms) : formatUpdated(ms, nowMs);
}

interface ItemProps {
  row: ApprovalRow;
  busy: boolean;
  nowMs: number;
  canSwipe: boolean;
  onOpen: (key: string) => void;
  onTap: (row: ApprovalRow) => void;
}

// One approval. It owns its wait, so a slow revoke on one row never moves another.
const ApprovalItem = memo(function ApprovalItem({
  row,
  busy,
  nowMs,
  canSwipe,
  onOpen,
  onTap,
}: ItemProps) {
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: busy, attempt });
  const badge = badgeCopy(row.risk.badge);
  const subtitle = busy
    ? approvalsCopy.revoking
    : [
        amountText(row),
        ageText(row.approvedAtMs, nowMs),
        ...(unverifiedTokenFlag(row) ? [copy.approvals.unverifiedToken] : []),
      ].join(' · ');
  return (
    <View style={styles.item}>
      <Row
        variant="approval"
        plate
        title={nameOf(row)}
        subtitle={subtitle}
        leading={
          busy ? <Spinner /> : <ApprovalLogo row={row} flag={approvalFlag(row, badge.variant)} />
        }
        badge={{ label: badge.label, variant: badge.variant }}
        state={busy ? 'disabled' : 'default'}
        onPress={() => {
          onTap(row);
        }}
        {...(canSwipe
          ? {
              onRevoke: () => {
                onOpen(row.key);
              },
            }
          : {})}
        testID={`approval-${row.key}`}
      />
      <ProgressLine
        phase={phase}
        words={approvalsCopy.removing}
        actions={[
          {
            label: approvalsCopy.keepWaiting,
            onPress: () => {
              setAttempt((value) => value + 1);
            },
          },
        ]}
        testID={`approval-progress-${row.key}`}
      />
    </View>
  );
});

export function ApprovalsView({
  state,
  nowMs,
  watchOnly,
  onRevoke,
  onRetry,
  onDismissNotice,
  refreshing,
  onRefresh,
  alerts = [],
  onOpenAlert,
  bottomClearance = 0,
  wallet,
}: ApprovalsViewProps) {
  const [filter, setFilter] = useState<ApprovalFilter>('all');
  const [network, setNetwork] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const [tried, setTried] = useState<ApprovalRow | null>(null);
  // The kit's capsule names the app and token with a logo; Android's snackbar keeps the sentence.
  const islandShape = Platform.OS !== 'android';

  const chains = state.chains.filter((chain) => network === null || chain.chainId === network);
  const allRows = chains.flatMap((chain) => chain.rows);
  const visible = useMemo(() => filterRows(allRows, filter).sort(compareRows), [allRows, filter]);
  const counted = state.chains.flatMap((chain) => chain.rows);
  const open = counted.find((row) => row.key === selected) ?? null;

  // A scan that is still paging with nothing found yet is as unfinished as a first load, so it shows the
  // same waiting state instead of an empty body.
  const loading = chains.filter(
    (chain) =>
      chain.status === 'loading' || (chain.status === 'backfilling' && allRows.length === 0),
  );
  const [retries, setRetries] = useState(0);
  // Runs for as long as skeletons show, including a first backfill that has produced no row yet. The
  // controller ends a scan that stops, but until it does the skeletons must never stand without words.
  const waited = useSlowOp({
    running: loading.length > 0,
    timeoutMs: slowOpTimeouts.chainRead,
    attempt: retries,
  });
  // Past the budget the words and Try again stay: the line has no timeout state of its own.
  const loadPhase = waited === 'timeout' ? 'stuck' : waited;
  // Only a network with no page yet is out of time: one still paging is moving, and the controller ends it if it stops.
  const outOfTime = waited === 'timeout' && chains.some((chain) => chain.status === 'loading');
  const failed = chains.filter(
    (chain) =>
      (chain.status === 'unavailable' || chain.status === 'offline') &&
      !chain.cached &&
      chain.rows.length === 0,
  );
  // Offline is the phone's state, not a network's: it is named as such so the fix is clear.
  const onlyOffline = failed.length > 0 && failed.every((chain) => chain.status === 'offline');
  const everyFailed = chains.length > 0 && failed.length === chains.length;
  const backfilling = chains.some((chain) => chain.status === 'backfilling');
  const scanning = backfilling || chains.some((chain) => chain.status === 'loading');
  const degraded = chains.filter(
    (chain) =>
      (chain.status === 'unavailable' || chain.status === 'offline') && !failed.includes(chain),
  );
  const oldest = degraded.reduce<number | null>(
    (low, chain) =>
      chain.updatedAtMs === null
        ? low
        : low === null
          ? chain.updatedAtMs
          : Math.min(low, chain.updatedAtMs),
    null,
  );
  const offline = state.chains.some((chain) => chain.status === 'offline');
  const allDone = loading.length === 0 && !everyFailed;
  const allOffline = everyFailed && chains.every((chain) => chain.status === 'offline');

  // The pill says what the screen knows: it never claims to be watching what it could not read.
  const pill: { tone: GuardPillTone; label: string } = everyFailed
    ? allOffline
      ? { tone: 'asleep', label: protectionCopy.pill.offline }
      : { tone: 'warning', label: protectionCopy.pill.limited }
    : loading.length > 0 && counted.length === 0
      ? outOfTime
        ? { tone: 'warning', label: approvalsCopy.pill.cantCheck }
        : { tone: 'neutral', label: protectionCopy.pill.checking }
      : failed.length > 0 || degraded.length > 0
        ? // Older data on screen is limited protection too: the pill and the banner never disagree.
          { tone: 'warning', label: protectionCopy.pill.limited }
        : // Safe needs every network read: rows from one must not vouch for another still loading.
          scanning
          ? { tone: 'neutral', label: protectionCopy.pill.checking }
          : {
              tone: 'safe',
              label:
                counted.length === 0
                  ? approvalsCopy.pill.watchingNone
                  : approvalsCopy.pill.watching(counted.length),
            };

  const persistentNotice =
    state.notice === null || state.notice.kind === 'revoked' ? null : state.notice;
  const canRevoke = !watchOnly && !(open !== null && chainOf(state, open)?.status === 'offline');
  const swipeable = !watchOnly && !offline;

  const openRow = useCallback((key: string) => {
    setSelected(key);
    setHelpOpen(false);
  }, []);

  const tapRow = useCallback(
    (tapped: ApprovalRow) => {
      const about = onOpenAlert === undefined ? null : alertForRow(tapped, alerts);
      if (about === null) openRow(tapped.key);
      else onOpenAlert?.(about.key);
    },
    [alerts, onOpenAlert, openRow],
  );

  const retryAll = (ids: readonly number[]) => {
    setRetries((value) => value + 1);
    ids.forEach((id) => {
      onRetry(id);
    });
  };

  const failureText =
    persistentNotice === null
      ? null
      : persistentNotice.kind === 'revoke-failed' && tried !== null
        ? approvalsCopy.revokeError(nameOf(tried))
        : noticeText(persistentNotice);

  const header = (
    <View style={styles.header}>
      {watchOnly ? (
        <Banner
          variant="info"
          title={walletCopy.approvalsWatch.title}
          message={walletCopy.approvalsWatch.message}
          testID="approvals-watch-banner"
        />
      ) : null}
      <SegmentedControl
        options={filterOptions}
        value={filter}
        onChange={setFilter}
        label={copy.approvals.filterLabel}
        testID="approvals-filter"
      />

      {failureText === null ? null : (
        <Banner
          variant="warning"
          title={copy.approvals.noticeTitle}
          message={failureText}
          onDismiss={onDismissNotice}
          testID="approvals-notice"
        />
      )}

      {degraded.length > 0 && failed.length === 0 && loading.length === 0 ? (
        <Banner
          variant="info"
          title={approvalsCopy.staleTitle}
          message={approvalsCopy.stale(oldest === null ? '' : staleWhen(oldest, nowMs))}
          actionLabel={approvalsCopy.tryAgain}
          onAction={() => {
            retryAll(degraded.map((chain) => chain.chainId));
          }}
          testID="approvals-stale"
        />
      ) : null}
      {state.chains.some((chain) => !chain.riskComplete) ? (
        <AppText
          variant="footnote"
          color="secondary"
          style={styles.centred}
          testID="approvals-partial-risk"
        >
          {copy.approvals.partialRisk}
        </AppText>
      ) : null}

      {loading.length === 0 ? null : (
        <View
          style={styles.skeletons}
          accessible
          accessibilityState={{ busy: true }}
          accessibilityLabel={approvalsCopy.loadingWords}
          testID="approvals-loading"
        >
          {[0, 1, 2].map((key) => (
            <ApprovalSkeleton key={key} />
          ))}
        </View>
      )}
      {loading.length === 0 ? null : (
        <ProgressLine
          phase={loadPhase}
          align="start"
          words={approvalsCopy.loadingWords}
          stuckWords={approvalsCopy.slowStuck}
          actions={[
            {
              label: approvalsCopy.tryAgain,
              onPress: () => {
                retryAll(loading.map((chain) => chain.chainId));
              },
            },
          ]}
          testID="approvals-progress"
        />
      )}

      {everyFailed ? (
        allOffline ? (
          <EmptyState
            title={copy.approvals.offlineEmpty}
            body={copy.approvals.offlineEmptyBody}
            testID="approvals-failed"
          />
        ) : (
          <Banner
            variant="info"
            icon="serverOff"
            title={approvalsCopy.couldntCheck.title}
            message={approvalsCopy.couldntCheck.body}
            actionLabel={approvalsCopy.tryAgain}
            onAction={() => {
              retryAll(failed.map((chain) => chain.chainId));
            }}
            testID="approvals-failed"
          />
        )
      ) : failed.length > 0 && loading.length === 0 ? (
        <Banner
          variant="info"
          title={onlyOffline ? approvalsCopy.partialOffline.title : approvalsCopy.partial.title}
          message={
            degraded.length === 0
              ? onlyOffline
                ? approvalsCopy.partialOffline.body(namesOf(failed))
                : approvalsCopy.partial.body(namesOf(failed))
              : approvalsCopy.partial.bodyWithOlder(
                  namesOf(failed),
                  namesOf(degraded),
                  degraded.length,
                  oldest === null ? '' : staleWhen(oldest, nowMs),
                )
          }
          actionLabel={approvalsCopy.tryAgain}
          onAction={() => {
            retryAll([...failed, ...degraded].map((chain) => chain.chainId));
          }}
          testID="approvals-partial"
        />
      ) : null}

      {allDone && allRows.length === 0 && (failed.length > 0 || degraded.length > 0) ? (
        <EmptyState
          mood="warn"
          title={approvalsCopy.partialEmpty.title}
          body={approvalsCopy.partialEmpty.body}
          testID="approvals-partial-empty"
        />
      ) : null}

      {allDone &&
      visible.length === 0 &&
      failed.length === 0 &&
      (allRows.length > 0 || degraded.length === 0) ? (
        allRows.length === 0 ? (
          <EmptyState
            mood="happy"
            title={
              filter === 'all' ? approvalsCopy.empty.title : approvalsCopy.filterEmpty[filter].title
            }
            body={
              filter === 'all' ? approvalsCopy.empty.body : approvalsCopy.filterEmpty[filter].body
            }
            testID="approvals-empty"
          />
        ) : (
          <EmptyState
            title={copy.approvals.filterEmptyTitle}
            body={copy.approvals.filterEmptyBody}
            actionLabel={copy.approvals.showAll}
            onAction={() => {
              setFilter('all');
            }}
            testID="approvals-filter-empty"
          />
        )
      ) : null}
    </View>
  );

  const footer = (
    <View style={styles.footer}>
      {backfilling && allRows.length > 0 ? (
        <AppText
          variant="footnote"
          color="secondary"
          style={styles.centred}
          testID="approvals-scanning"
        >
          {copy.approvals.scanning(allRows.length)}
        </AppText>
      ) : null}
    </View>
  );

  return (
    <Screen
      title={copy.approvals.title}
      heading="large"
      barCentre={<GuardPill tone={pill.tone} label={pill.label} testID="approvals-pill" />}
      trailing={
        state.chains.length > 1 ? (
          <IconButton
            icon="filter"
            label={approvalsCopy.filter.label}
            onPress={() => {
              setFiltering(true);
            }}
            testID="approvals-filter-button"
          />
        ) : undefined
      }
    >
      <ScreenList
        testID="approvals-list"
        data={visible}
        extraData={{ revoking: state.revoking, nowMs, swipeable, alerts }}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => (
          <ApprovalItem
            row={item}
            busy={state.revoking.has(item.key)}
            nowMs={nowMs}
            canSwipe={swipeable}
            onOpen={openRow}
            onTap={tapRow}
          />
        )}
        ListHeaderComponent={
          <>
            {wallet === undefined ? null : <WalletTitleChip {...wallet} />}
            {header}
          </>
        }
        ListFooterComponent={footer}
        contentContainerStyle={{ paddingBottom: bottomClearance }}
        refreshing={refreshing}
        onRefresh={onRefresh}
      />

      <Sheet
        visible={open !== null}
        title={open === null ? '' : nameOf(open)}
        onDismiss={() => {
          setSelected(null);
        }}
        actions={
          open === null || watchOnly || state.revoking.has(open.key) ? undefined : (
            <Button
              label={approvalsCopy.revoke}
              variant={open.risk.level === 'red' ? 'destructive' : 'secondary'}
              state={canRevoke && open.revocable ? 'default' : 'disabled'}
              onPress={() => {
                setTried(open);
                setSelected(null);
                onRevoke(open);
              }}
              testID="approval-revoke"
            />
          )
        }
      >
        {open === null ? null : (
          <Detail
            row={open}
            watchOnly={watchOnly}
            offline={chainOf(state, open)?.status === 'offline'}
            helpOpen={helpOpen}
            onToggleHelp={() => {
              setHelpOpen((value) => !value);
            }}
            nowMs={nowMs}
          />
        )}
      </Sheet>

      <Sheet
        visible={filtering}
        title={approvalsCopy.filter.title}
        onDismiss={() => {
          setFiltering(false);
        }}
      >
        <View style={styles.chips} accessibilityRole="radiogroup">
          <Chip
            label={copy.approvals.allNetworks}
            selected={network === null}
            onPress={() => {
              setNetwork(null);
              setFiltering(false);
            }}
          />
          {state.chains.map((chain) => (
            <Chip
              key={chain.chainId}
              label={chain.name}
              selected={network === chain.chainId}
              onPress={() => {
                setNetwork(chain.chainId);
                setFiltering(false);
              }}
            />
          ))}
        </View>
      </Sheet>

      <Toast
        visible={state.notice?.kind === 'revoked'}
        bottomOffset={bottomClearance > 0 ? theme.size['nav-bar'] : 0}
        message={
          state.notice?.kind !== 'revoked'
            ? ''
            : islandShape && state.notice.permits === undefined
              ? `${spenderName(state.notice.spender, state.notice.chainId) ?? shortAddress(state.notice.spender)} · ${state.notice.symbol}`
              : noticeText(state.notice)
        }
        {...(islandShape && state.notice?.kind === 'revoked' && state.notice.permits === undefined
          ? {
              caption: approvalsCopy.revokedCaption,
              trailing: approvalsCopy.revokedSafe,
              logo: (
                <TokenAvatar
                  size="toast"
                  symbol={state.notice.symbol}
                  {...(state.notice.chainId === undefined || state.notice.token === undefined
                    ? {}
                    : avatarLogos(state.notice.chainId, state.notice.token, state.notice.symbol))}
                />
              ),
            }
          : {})}
        onDismiss={onDismissNotice}
      />
    </Screen>
  );
}

// A card as it will look: a logo, two lines and a badge, so the list does not jump when rows arrive.
function ApprovalSkeleton() {
  return (
    <View testID="approval-skeleton" style={styles.skeletonCard}>
      <Skeleton
        width={theme.size['avatar-token']}
        height={theme.size['avatar-token']}
        radius="full"
      />
      <View style={styles.skeletonLines}>
        <Skeleton text="callout" ratio={0.55} radius="skeleton" />
        <Skeleton text="footnote" ratio={0.8} radius="skeleton" />
      </View>
      <View testID="approval-skeleton-badge">
        <Skeleton width={theme.size['icon-xl']} height={theme.size['icon-md']} radius="full" />
      </View>
    </View>
  );
}

function Detail({
  row,
  watchOnly,
  offline,
  helpOpen,
  onToggleHelp,
  nowMs,
}: {
  row: ApprovalRow;
  watchOnly: boolean;
  offline: boolean;
  helpOpen: boolean;
  onToggleHelp: () => void;
  nowMs: number;
}) {
  const badge = badgeCopy(row.risk.badge);
  const chain = chainById(row.chainId);
  const unlimited = isUnlimited(row);
  return (
    <View style={styles.detail}>
      <Pressable
        testID="badge-help"
        accessibilityRole="button"
        accessibilityLabel={`${badge.label}. ${copy.approvals.helpTitle}`}
        accessibilityState={{ expanded: helpOpen }}
        onPress={onToggleHelp}
        style={styles.badgeRow}
      >
        <Badge variant={badge.variant} label={badge.label} testID="detail-badge" />
        <AppText variant="footnote" color="secondary">
          {copy.approvals.helpTitle}
        </AppText>
      </Pressable>
      {helpOpen ? <AppText variant="subhead">{badge.help}</AppText> : null}

      <AppText variant="footnote" color="secondary">
        {approvalsCopy.detail.appAddress}
      </AppText>
      <AddressText address={row.spender} testID="approval-address" />

      <Field label={copy.approvals.detail.network} value={chain.name} />
      <Field label={copy.approvals.detail.token} value={row.symbol} />
      {unverifiedTokenFlag(row) ? (
        <AppText variant="subhead">{copy.approvals.unverifiedToken}</AppText>
      ) : null}
      <Field
        label={copy.approvals.detail.amount}
        value={
          unlimited
            ? approvalsCopy.unlimited
            : row.confirmed || row.standard === 'erc721' || row.standard.endsWith('_all')
              ? amountText(row)
              : row.symbol
        }
        danger={unlimited}
      />
      {row.approvedAtMs === null ? null : (
        <Field
          label={copy.approvals.detail.approved}
          value={`${formatAbsolute(row.approvedAtMs)} · ${ageText(row.approvedAtMs, nowMs)}`}
        />
      )}
      {row.revocable ? null : <AppText variant="subhead">{copy.approvals.notRevocable}</AppText>}
      {row.standard === 'permit2' ? (
        <AppText variant="subhead" testID="permit-note">
          {copy.approvals.permitNote}
        </AppText>
      ) : null}

      {row.risk.reasons.length === 0 ? null : (
        <View style={styles.reasons}>
          <AppText variant="footnote" color="secondary">
            {copy.approvals.detail.why}
          </AppText>
          {row.risk.reasons.map((reason) => (
            <AppText key={reason} variant="subhead">
              {reasonLine(reason)}
            </AppText>
          ))}
        </View>
      )}

      {watchOnly ? <AppText variant="subhead">{copy.approvals.watchOnly}</AppText> : null}
      {offline ? (
        <AppText variant="subhead" color="secondary" testID="approval-offline">
          {approvalsCopy.offlineReason}
        </AppText>
      ) : null}
    </View>
  );
}

/** One line per reason: the shared title, which reads the same before and after an approval. */
function reasonLine(reason: string): string {
  return reasonText(reason)?.title ?? copy.approvals.unknownReason;
}

function Field({
  label,
  value,
  danger = false,
}: {
  label: string;
  value: string;
  danger?: boolean;
}) {
  return (
    <View style={styles.field}>
      <AppText variant="footnote" color="secondary">
        {label}
      </AppText>
      <AppText variant="body" style={danger ? styles.danger : undefined}>
        {value}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { gap: theme.space['4'], paddingBottom: theme.space['4'] },
  chips: { flexWrap: 'wrap', flexDirection: 'row', gap: theme.space['2'] },
  skeletons: { gap: theme.space['3'] },
  skeletonCard: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: theme.size['row-min'],
    padding: theme.space['3'],
  },
  skeletonLines: { flex: 1, gap: theme.space['2'] },
  item: { paddingBottom: theme.space['2'] },
  centred: { textAlign: 'center' },
  footer: { gap: theme.space['4'], paddingTop: theme.space['2'] },
  detail: { gap: theme.space['3'] },
  badgeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    minHeight: theme.size['touch-min-android'],
  },
  reasons: { gap: theme.space['1'] },
  field: { gap: theme.space['0.5'] },
  danger: { color: theme.color.status.danger },
});

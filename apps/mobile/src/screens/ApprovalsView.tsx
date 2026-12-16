import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';

import type { ApprovalsState, ChainView, Notice } from '../approvals/controller';
import type { RevokedItem } from '../approvals/revoked';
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
import { spenderName } from '../approvals/spenderName';
import type { RevokeAllState } from '../approvals/useRevokeAll';
import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { Dialog } from '../components/Dialog';
import { EmptyState } from '../components/EmptyState';
import { GuardianMark } from '../components/GuardianMark';
import { navBarHeight } from '../components/metrics';
import { ProgressLine } from '../components/ProgressLine';
import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { SegmentedControl } from '../components/SegmentedControl';
import { Sheet } from '../components/Sheet';
import { Skeleton } from '../components/Skeleton';
import { Spinner } from '../components/Spinner';
import { Toast } from '../components/Toast';
import { TokenAvatar } from '../components/TokenAvatar';
import { useSlowOp } from '../components/useSlowOp';
import { chainById, nativeInfo } from '../chains/chains';
import { approvalsCopy } from '../copy/approvals';
import { copy } from '../copy/copy';
import { formatTokenDetail } from '../money/amount';
import { reasonText } from '../signing/reasons';
import { theme } from '../theme';
import { formatAbsolute, formatUpdated } from '../time/time';
import { Screen } from './Screen';
import { ScreenList } from './ScreenList';

export interface RevokeAllControl {
  state: RevokeAllState;
  onStart: (rows: ApprovalRow[]) => void;
  onStop: () => void;
  onKeepWaiting: () => void;
  onReset: () => void;
}

export interface ApprovalsViewProps {
  state: ApprovalsState;
  nowMs: number;
  watchOnly: boolean;
  /** Opens the native signing sheet for this row's revoke. */
  onRevoke: (row: ApprovalRow) => void;
  onRetry: (chainId: number) => void;
  onDismissNotice: () => void;
  /** The first-open line has been dismissed, here or on an earlier visit. */
  explainerSeen: boolean;
  onDismissExplainer: () => void;
  /** Revokes that went through, newest first. */
  revoked: readonly RevokedItem[];
  refreshing: boolean;
  onRefresh: () => void;
  revokeAll: RevokeAllControl;
  bottomClearance?: number;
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
    case 'revoke-failed':
      return copy.approvals.revokeFailed;
    case 'not-revocable':
      return copy.approvals.notRevocable;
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
function nameOf(row: Pick<ApprovalRow, 'spender'>): string {
  return spenderName(row.spender) ?? approvalsCopy.anAppTitle;
}

function chainOf(state: ApprovalsState, row: ApprovalRow): ChainView | undefined {
  return state.chains.find((chain) => chain.chainId === row.chainId);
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
}

// One approval. It owns its wait, so a slow revoke on one row never moves another.
const ApprovalItem = memo(function ApprovalItem({ row, busy, nowMs, canSwipe, onOpen }: ItemProps) {
  const [attempt, setAttempt] = useState(0);
  const phase = useSlowOp({ running: busy, attempt });
  const badge = badgeCopy(row.risk.badge);
  const unlimited = isUnlimited(row);
  const named = spenderName(row.spender) !== null;
  const subtitle = busy
    ? approvalsCopy.revoking
    : [
        ...(named ? [] : [shortAddress(row.spender)]),
        unlimited ? row.symbol : amountText(row),
        ageText(row.approvedAtMs, nowMs),
        ...(unverifiedTokenFlag(row) ? [copy.approvals.unverifiedToken] : []),
      ].join(' · ');
  return (
    <View style={styles.item}>
      <Row
        variant="approval"
        title={nameOf(row)}
        subtitle={subtitle}
        leading={busy ? <Spinner /> : <TokenAvatar symbol={row.symbol} />}
        {...(unlimited && !busy
          ? { value: approvalsCopy.unlimited, valueTone: 'danger' as const }
          : {})}
        badge={{ label: badge.label, variant: badge.variant }}
        state={busy ? 'disabled' : 'default'}
        onPress={() => {
          onOpen(row.key);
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
  explainerSeen,
  onDismissExplainer,
  revoked,
  refreshing,
  onRefresh,
  revokeAll,
  bottomClearance = 0,
}: ApprovalsViewProps) {
  const [filter, setFilter] = useState<ApprovalFilter>('all');
  const [network, setNetwork] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [tried, setTried] = useState<ApprovalRow | null>(null);

  const chains = state.chains.filter((chain) => network === null || chain.chainId === network);
  const allRows = chains.flatMap((chain) => chain.rows);
  const visible = useMemo(() => filterRows(allRows, filter).sort(compareRows), [allRows, filter]);
  const counted = state.chains.flatMap((chain) => chain.rows);
  const open = counted.find((row) => row.key === selected) ?? null;

  const loading = chains.filter((chain) => chain.status === 'loading');
  const loadPhase = useSlowOp({ running: loading.length > 0 });
  const failed = chains.filter(
    (chain) =>
      (chain.status === 'unavailable' || chain.status === 'offline') &&
      !chain.cached &&
      chain.rows.length === 0,
  );
  const everyFailed = chains.length > 0 && failed.length === chains.length;
  const backfilling = chains.some((chain) => chain.status === 'backfilling');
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

  const hasRed = counted.some((row) => row.risk.level === 'red');
  const hasCaution = counted.some((row) => row.risk.level === 'caution');
  const risky = counted.filter((entry) => entry.risk.level !== 'safe').length;
  const persistentNotice =
    state.notice === null || state.notice.kind === 'revoked' ? null : state.notice;
  const canRevoke = !watchOnly && !(open !== null && chainOf(state, open)?.status === 'offline');
  const swipeable = !watchOnly && !offline;

  // A network that cannot be reached cannot take a revoke, so its approvals wait for another run.
  const offlineChains = useMemo(
    () => new Set(state.chains.filter((chain) => chain.status === 'offline').map((c) => c.chainId)),
    [state],
  );
  const revocable = useMemo(
    () =>
      counted.filter((row) => row.revocable && !offlineChains.has(row.chainId)).sort(compareRows),
    [counted, offlineChains],
  );
  const skipped = counted.filter((row) => row.revocable && offlineChains.has(row.chainId)).length;
  const running = revokeAll.state.phase === 'running';
  const allPhase = useSlowOp({
    running,
    attempt: revokeAll.state.place * 1000 + revokeAll.state.keeps,
  });

  const openRow = useCallback(
    (key: string) => {
      onDismissExplainer();
      setSelected(key);
      setHelpOpen(false);
    },
    [onDismissExplainer],
  );

  const failureText =
    persistentNotice === null
      ? null
      : persistentNotice.kind === 'revoke-failed' && tried !== null
        ? approvalsCopy.revokeError(spenderName(tried.spender) ?? shortAddress(tried.spender))
        : noticeText(persistentNotice);

  const header = (
    <View style={styles.header}>
      {explainerSeen ? null : (
        <View style={styles.explainer} testID="approvals-explainer">
          <AppText variant="callout" color="secondary">
            {approvalsCopy.explainer.line}
          </AppText>
          <Button
            label={approvalsCopy.explainer.gotIt}
            variant="ghost"
            size="sm"
            width="auto"
            onPress={onDismissExplainer}
            testID="approvals-explainer-dismiss"
          />
        </View>
      )}

      {counted.length === 0 ? null : (
        <View
          style={styles.summary}
          accessible
          accessibilityLabel={`${approvalsCopy.summary(counted.length)}${risky === 0 ? '' : `. ${approvalsCopy.riskyCount(risky)}`}`}
          testID="approvals-summary"
        >
          <GuardianMark
            size="sm"
            mood={hasRed ? 'alarm' : hasCaution ? 'warn' : 'happy'}
            decorative
          />
          <View style={styles.summaryText}>
            <AppText variant="headline">{approvalsCopy.summary(counted.length)}</AppText>
            {risky === 0 ? null : (
              <AppText variant="callout" color="secondary">
                {approvalsCopy.riskyCount(risky)}
              </AppText>
            )}
          </View>
        </View>
      )}

      <SegmentedControl
        options={filterOptions}
        value={filter}
        onChange={setFilter}
        label={copy.approvals.filterLabel}
        testID="approvals-filter"
      />

      {state.chains.length > 1 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chips}
          accessibilityRole="radiogroup"
          accessibilityLabel={copy.common.network}
        >
          <Chip
            label={copy.approvals.allNetworks}
            selected={network === null}
            onPress={() => {
              setNetwork(null);
            }}
          />
          {state.chains.map((chain) => (
            <Chip
              key={chain.chainId}
              label={chain.name}
              selected={network === chain.chainId}
              onPress={() => {
                setNetwork(chain.chainId);
              }}
            />
          ))}
        </ScrollView>
      ) : null}

      {failureText === null ? null : (
        <Banner
          variant="warning"
          title={copy.approvals.noticeTitle}
          message={failureText}
          onDismiss={onDismissNotice}
          testID="approvals-notice"
        />
      )}

      {degraded.length === 0 ? null : (
        <Banner
          variant="info"
          title={approvalsCopy.staleTitle}
          message={approvalsCopy.stale(oldest === null ? '' : staleWhen(oldest, nowMs))}
          testID="approvals-stale"
        />
      )}
      {state.chains.some((chain) => !chain.riskComplete) ? (
        <AppText variant="footnote" color="secondary" testID="approvals-partial-risk">
          {copy.approvals.partialRisk}
        </AppText>
      ) : null}

      {loading.map((chain) => (
        <View
          key={chain.chainId}
          style={styles.skeletons}
          accessible
          accessibilityState={{ busy: true }}
          accessibilityLabel={copy.approvals.loading(chain.name)}
        >
          <AppText variant="footnote" color="secondary">
            {copy.approvals.loading(chain.name)}
          </AppText>
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} width="100%" height={theme.size['row-min']} radius="md" />
          ))}
        </View>
      ))}
      {loading.length === 0 ? null : (
        <ProgressLine
          phase={loadPhase}
          words={approvalsCopy.loadingWords}
          actions={[
            {
              label: approvalsCopy.tryAgain,
              onPress: () => {
                loading.forEach((chain) => {
                  onRetry(chain.chainId);
                });
              },
            },
          ]}
          testID="approvals-progress"
        />
      )}

      {everyFailed ? (
        <EmptyState
          title={
            chains.every((chain) => chain.status === 'offline')
              ? copy.approvals.offlineEmpty
              : copy.approvals.backendDown
          }
          body={
            chains.every((chain) => chain.status === 'offline')
              ? copy.approvals.offlineEmptyBody
              : copy.approvals.backendDownBody
          }
          {...(chains.every((chain) => chain.status === 'offline')
            ? {}
            : {
                actionLabel: copy.approvals.retry,
                onAction: () => {
                  chains.forEach((chain) => {
                    onRetry(chain.chainId);
                  });
                },
              })}
          testID="approvals-failed"
        />
      ) : null}

      {!everyFailed
        ? failed.map((chain) => (
            <View key={chain.chainId} style={styles.partial}>
              <AppText variant="footnote" color="secondary">
                {copy.approvals.chainFailed(chain.name)}
              </AppText>
              <Button
                label={copy.approvals.retry}
                variant="ghost"
                size="sm"
                width="auto"
                onPress={() => {
                  onRetry(chain.chainId);
                }}
                testID={`retry-${String(chain.chainId)}`}
              />
            </View>
          ))
        : null}

      {allDone && visible.length === 0 && failed.length < chains.length ? (
        allRows.length === 0 ? (
          backfilling ? null : (
            <EmptyState
              mood="happy"
              title={approvalsCopy.empty.title}
              body={approvalsCopy.empty.body}
              testID="approvals-empty"
            />
          )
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
      {backfilling ? (
        <AppText variant="footnote" color="secondary" testID="approvals-scanning">
          {copy.approvals.scanning(allRows.length)}
        </AppText>
      ) : null}

      {watchOnly ||
      (revocable.length === 0 && skipped === 0 && revokeAll.state.phase === 'idle') ? null : (
        <View style={styles.revokeAll} testID="approvals-revoke-all-block">
          {running ? (
            <View style={styles.progress} testID="approvals-revoke-all-progress">
              <View style={styles.progressLine}>
                <Spinner />
                <AppText variant="callout" accessibilityLiveRegion="polite">
                  {approvalsCopy.revokeAll.progress(revokeAll.state.place, revokeAll.state.total)}
                </AppText>
              </View>
              <ProgressLine
                phase={allPhase}
                words={approvalsCopy.removing}
                actions={[
                  {
                    label: approvalsCopy.revokeAll.keepWaiting,
                    onPress: revokeAll.onKeepWaiting,
                  },
                  { label: approvalsCopy.revokeAll.stop, onPress: revokeAll.onStop },
                ]}
                testID="approvals-revoke-all-wait"
              />
            </View>
          ) : revokeAll.state.phase === 'idle' ? null : (
            <View style={styles.progress} testID="approvals-revoke-all-result">
              <AppText variant="callout">
                {revokeAll.state.phase === 'finished'
                  ? approvalsCopy.revokeAll.finished
                  : approvalsCopy.revokeAll.stopped(revokeAll.state.revoked)}
              </AppText>
              <Button
                label={approvalsCopy.explainer.gotIt}
                variant="ghost"
                size="sm"
                width="auto"
                onPress={revokeAll.onReset}
                testID="approvals-revoke-all-done"
              />
            </View>
          )}
          {revocable.length === 0 && skipped === 0 ? null : (
            <Button
              label={approvalsCopy.revokeAll.action}
              variant="destructive-soft"
              width="full"
              state={running || revocable.length === 0 ? 'disabled' : 'default'}
              {...(revocable.length === 0 ? { reason: approvalsCopy.offlineReason } : {})}
              onPress={() => {
                setConfirming(true);
              }}
              testID="approvals-revoke-all"
            />
          )}
        </View>
      )}

      {revoked.length === 0 ? null : (
        <View testID="approvals-revoked">
          <SectionHeader title={approvalsCopy.revokedHeader} testID="approvals-revoked-header" />
          {revoked.map((item) => (
            <Row
              key={item.key}
              variant="transaction"
              title={spenderName(item.spender) ?? approvalsCopy.anAppTitle}
              subtitle={[
                ...(spenderName(item.spender) === null ? [shortAddress(item.spender)] : []),
                item.symbol,
                formatUpdated(item.atMs, nowMs),
              ].join(' · ')}
              leading={<TokenAvatar symbol={item.symbol} />}
              badge={{ label: approvalsCopy.revokedRow, variant: 'neutral' }}
              testID={`approvals-revoked-${item.key}`}
            />
          ))}
        </View>
      )}
    </View>
  );

  return (
    <Screen title={copy.approvals.title} heading="large">
      <ScreenList
        testID="approvals-list"
        data={visible}
        extraData={{ revoking: state.revoking, nowMs, swipeable }}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => (
          <ApprovalItem
            row={item}
            busy={state.revoking.has(item.key)}
            nowMs={nowMs}
            canSwipe={swipeable}
            onOpen={openRow}
          />
        )}
        ListHeaderComponent={header}
        ListFooterComponent={footer}
        contentContainerStyle={{ paddingBottom: bottomClearance }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={theme.color.text.secondary}
          />
        }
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

      <Dialog
        visible={confirming}
        variant="destructive"
        title={approvalsCopy.revokeAll.title}
        body={
          skipped === 0
            ? approvalsCopy.revokeAll.body(revocable.length)
            : `${approvalsCopy.revokeAll.body(revocable.length)} ${approvalsCopy.revokeAll.skipped(skipped)}`
        }
        confirm={{
          label: approvalsCopy.revokeAll.action,
          onPress: () => {
            setConfirming(false);
            onDismissExplainer();
            revokeAll.onStart(revocable);
          },
        }}
        cancel={{
          label: approvalsCopy.revokeAll.cancel,
          onPress: () => {
            setConfirming(false);
          },
        }}
        testID="revoke-all-dialog"
      />

      <Toast
        visible={state.notice?.kind === 'revoked'}
        bottomOffset={bottomClearance > 0 ? navBarHeight : 0}
        message={state.notice?.kind === 'revoked' ? noticeText(state.notice) : ''}
        onDismiss={onDismissNotice}
      />
    </Screen>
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
  explainer: { alignItems: 'flex-start', gap: theme.space['1'] },
  summary: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    flexDirection: 'row',
    gap: theme.space['3'],
    padding: theme.space['4'],
  },
  summaryText: { flex: 1, gap: theme.space['0.5'] },
  chips: { gap: theme.space['2'] },
  skeletons: { gap: theme.space['3'] },
  partial: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  item: { paddingBottom: theme.space['2'] },
  footer: { gap: theme.space['4'], paddingTop: theme.space['2'] },
  revokeAll: { gap: theme.space['3'] },
  progress: { gap: theme.space['2'] },
  progressLine: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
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

import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import type { ApprovalsState, ChainView, Notice } from '../approvals/controller';
import {
  ageText,
  amountText,
  badgeCopy,
  compareRows,
  filterRows,
  shortAddress,
  titleOf,
  unverifiedTokenFlag,
  type ApprovalFilter,
  type ApprovalRow,
} from '../approvals/rows';
import { AddressText } from '../components/AddressText';
import { AppText } from '../components/AppText';
import { Badge } from '../components/Badge';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { Chip } from '../components/Chip';
import { EmptyState } from '../components/EmptyState';
import { GuardPill } from '../components/GuardPill';
import { Row } from '../components/Row';
import { SegmentedControl } from '../components/SegmentedControl';
import { Sheet } from '../components/Sheet';
import { Skeleton } from '../components/Skeleton';
import { Toast } from '../components/Toast';
import { TokenAvatar } from '../components/TokenAvatar';
import { chainById, nativeInfo } from '../chains/chains';
import { copy } from '../copy/copy';
import { formatTokenDetail } from '../money/amount';
import { reasonText } from '../signing/reasons';
import { theme } from '../theme';
import { formatAbsolute, formatUpdated } from '../time/time';
import { Screen } from './Screen';

export interface ApprovalsViewProps {
  state: ApprovalsState;
  nowMs: number;
  watchOnly: boolean;
  /** Opens the native signing sheet for this row's revoke. */
  onRevoke: (row: ApprovalRow) => void;
  onRetry: (chainId: number) => void;
  onDismissNotice: () => void;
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
      return copy.approvals.offline;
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

export function ApprovalsView({
  state,
  nowMs,
  watchOnly,
  onRevoke,
  onRetry,
  onDismissNotice,
  bottomClearance = 0,
}: ApprovalsViewProps) {
  const [filter, setFilter] = useState<ApprovalFilter>('all');
  const [network, setNetwork] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);

  const chains = state.chains.filter((chain) => network === null || chain.chainId === network);
  const allRows = chains.flatMap((chain) => chain.rows);
  const visible = filterRows(allRows, filter).sort(compareRows);
  const counted = state.chains.flatMap((chain) => chain.rows);
  const open = counted.find((row) => row.key === selected) ?? null;

  const loading = chains.filter((chain) => chain.status === 'loading');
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
  const unavailableWithData = degraded.some((chain) => chain.status === 'unavailable');
  const oldest = degraded.reduce<number | null>(
    (low, chain) =>
      chain.updatedAtMs === null
        ? low
        : low === null
          ? chain.updatedAtMs
          : Math.min(low, chain.updatedAtMs),
    null,
  );
  const offline = chains.some((chain) => chain.status === 'offline');
  const allDone = loading.length === 0 && !everyFailed;

  const hasRed = counted.some((row) => row.risk.level === 'red');
  const hasCaution = counted.some((row) => row.risk.level === 'caution');
  const tone = hasRed ? 'danger' : hasCaution ? 'warning' : 'safe';
  const persistentNotice =
    state.notice === null || state.notice.kind === 'revoked' ? null : state.notice;
  const risky = counted.filter((entry) => entry.risk.level !== 'safe').length;
  const canRevoke = !watchOnly && !(open !== null && chainOf(state, open)?.status === 'offline');

  return (
    <Screen title={copy.approvals.title} heading="large">
      {persistentNotice === null ? null : (
        <View style={styles.notice}>
          <Banner
            variant="warning"
            title={copy.approvals.noticeTitle}
            message={noticeText(persistentNotice)}
            onDismiss={onDismissNotice}
            testID="approvals-notice"
          />
        </View>
      )}
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]}
        testID="approvals-list"
      >
        <View style={styles.pillRow}>
          <GuardPill
            tone={tone}
            label={copy.approvals.pill(counted.length)}
            description={copy.approvals.pillDescription(counted.length, risky)}
          />
        </View>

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

        {unavailableWithData ? (
          <Banner
            variant="limited-protection"
            title={copy.approvals.limitedTitle}
            message={copy.approvals.stale(oldest === null ? '' : staleWhen(oldest, nowMs))}
            testID="approvals-limited"
          />
        ) : null}
        {state.chains.some((chain) => !chain.riskComplete) ? (
          <AppText variant="footnote" color="secondary" testID="approvals-partial-risk">
            {copy.approvals.partialRisk}
          </AppText>
        ) : null}
        {offline && !unavailableWithData && oldest !== null ? (
          <AppText variant="footnote" color="secondary">
            {copy.approvals.updated(formatUpdated(oldest, nowMs))}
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

        {everyFailed ? (
          <EmptyState
            icon={chains.some((chain) => chain.status === 'offline') ? 'wifi-off' : 'cloud'}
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
                title={copy.approvals.emptyTitle}
                body={copy.approvals.emptyBody}
                testID="approvals-empty"
              />
            )
          ) : (
            <EmptyState
              icon="info"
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

        {visible.map((row) => {
          const busy = state.revoking.has(row.key);
          const badge = badgeCopy(row.risk.badge);
          return (
            <Row
              key={row.key}
              variant="approval"
              title={titleOf(row)}
              subtitle={
                busy
                  ? copy.approvals.revoking
                  : [
                      amountText(row),
                      ageText(row.approvedAtMs, nowMs),
                      ...(unverifiedTokenFlag(row) ? [copy.approvals.unverifiedToken] : []),
                    ].join(' · ')
              }
              leading={<TokenAvatar symbol={row.symbol} />}
              badge={{ label: badge.label, variant: badge.variant }}
              state={busy ? 'disabled' : 'default'}
              onPress={() => {
                setSelected(row.key);
                setHelpOpen(false);
              }}
              onRevoke={() => {
                setSelected(row.key);
                setHelpOpen(false);
              }}
              testID={`approval-${row.key}`}
            />
          );
        })}

        {backfilling ? (
          <AppText variant="footnote" color="secondary" testID="approvals-scanning">
            {copy.approvals.scanning(allRows.length)}
          </AppText>
        ) : null}
      </ScrollView>

      <Sheet
        visible={open !== null}
        title={open === null ? '' : titleOf(open)}
        onDismiss={() => {
          setSelected(null);
        }}
        actions={
          open === null || watchOnly || state.revoking.has(open.key) ? undefined : (
            <Button
              label={copy.approvals.revoke}
              variant={open.risk.level === 'red' ? 'destructive' : 'secondary'}
              state={canRevoke && open.revocable ? 'default' : 'disabled'}
              onPress={() => {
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

      <Toast
        visible={state.notice?.kind === 'revoked'}
        message={state.notice?.kind === 'revoked' ? noticeText(state.notice) : ''}
        onDismiss={onDismissNotice}
      />
    </Screen>
  );
}

function chainOf(state: ApprovalsState, row: ApprovalRow): ChainView | undefined {
  return state.chains.find((chain) => chain.chainId === row.chainId);
}

function staleWhen(ms: number, nowMs: number): string {
  return nowMs - ms >= staleAfterMs ? formatAbsolute(ms) : formatUpdated(ms, nowMs);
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
        {copy.approvals.detail.spender}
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
          row.confirmed || row.standard === 'erc721' || row.standard.endsWith('_all')
            ? amountText(row)
            : row.symbol
        }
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
        <Banner
          variant="warning"
          title={copy.common.offline}
          message={copy.approvals.offline}
          testID="approval-offline"
        />
      ) : null}
    </View>
  );
}

/** One line per reason: the shared title, which reads the same before and after an approval. */
function reasonLine(reason: string): string {
  return reasonText(reason)?.title ?? copy.approvals.unknownReason;
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.field}>
      <AppText variant="footnote" color="secondary">
        {label}
      </AppText>
      <AppText variant="body">{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    gap: theme.space['4'],
    paddingHorizontal: theme.space['screen-gutter'],
  },
  notice: { paddingBottom: theme.space['3'], paddingHorizontal: theme.space['screen-gutter'] },
  pillRow: { alignItems: 'flex-start' },
  chips: { gap: theme.space['2'] },
  skeletons: { gap: theme.space['3'] },
  partial: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  detail: { gap: theme.space['3'] },
  badgeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    minHeight: theme.size['touch-min-android'],
  },
  reasons: { gap: theme.space['1'] },
  field: { gap: theme.space['0.5'] },
});

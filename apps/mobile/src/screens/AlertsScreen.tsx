import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { AlertActivity } from '../alerts/AlertActivity';
import { shortAge } from '../alerts/age';
import { segmentEnter } from '../alerts/enter';
import { suggestLimit } from '../alerts/limitSuggestion';
import { nameOf, presentAlert, type AtRisk } from '../alerts/present';
import { useAtRisk } from '../alerts/useAtRisk';
import { queuedWithdrawalBody, vaultPlace, vaultPlaceFromBook } from '../alerts/vaultQueued';
import { useVaultsSnapshot } from '../vaultbook/context';
import { orderByExposure, rowsForAlert } from '../alerts/revokePlan';
import { groupVaultChanges, handledAlerts, openAlerts } from '../alerts/state';
import type { ApprovalRow } from '../approvals/rows';
import { approvalsController } from '../approvals/useApprovals';
import { Toast } from '../components/Toast';
import { TokenAvatar } from '../components/TokenAvatar';
import { formatTokenList } from '../money/amount';
import { coreIsBroadGrant } from '../signing/coreLimit';
import { LimitSheet } from '../signing/ui/LimitSheet';
import { avatarLogos } from '../tokens/logos';
import type { Alert } from '../alerts/types';
import { useAlerts } from '../alerts/useAlerts';
import { useActivity } from '../history/useActivity';
import { AlertCard, type AlertCardProps, type AlertCardVariant } from '../components/AlertCard';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Sheet } from '../components/Sheet';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { GuardPill } from '../components/GuardPill';
import { IconButton } from '../components/IconButton';
import { PermissionState } from '../components/PermissionState';
import { ProgressLine } from '../components/ProgressLine';
import { SectionHeader } from '../components/SectionHeader';
import { SegmentedControl } from '../components/SegmentedControl';
import { Skeleton } from '../components/Skeleton';
import { useSlowOp } from '../components/useSlowOp';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { chainById } from '../chains/chains';
import { protectionBanner } from '../protection/banner';
import { ProtectionPill } from '../protection/ProtectionPill';
import { networkNameOf } from '../protection/networkName';
import { WatchLine } from '../protection/WatchLine';
import { useProtectionStatus } from '../protection/source';
import { NotificationPrePrompt } from '../push/NotificationPrePrompt';
import { useNotificationPermission } from '../push/usePermission';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatAbsolute } from '../time/time';
import { useAccounts, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { Screen } from './Screen';
import { ScreenList } from './ScreenList';

export interface AlertsScreenProps {
  account: WalletAccount;
  onOpenAlert: (key: string) => void;
  onReviewApprovals: () => void;
  /** Opens the app's own Settings, for the reasons that are fixed there. */
  onOpenSettings: () => void;
  /** Opens the full Activity list from a recent transaction. */
  onOpenActivity: () => void;
  onBack: () => void;
}

const tabs = ['all', 'security', 'activity'] as const;
type Tab = (typeof tabs)[number];

type Entry = { kind: 'alert'; alert: Alert } | { kind: 'header' } | { kind: 'activity' };

const skeletonCards = 3;
// A card is a title line over two lines of words, plus its padding.
const skeletonHeight = theme.size['row-min'] * 2;

function variantOf(alert: Alert): AlertCardVariant {
  if (alert.state === 'expected') return 'expected';
  if (alert.state !== 'open') return 'acknowledged';
  return alert.level === 'red' ? 'critical' : 'warning';
}

interface AlertItemProps {
  alert: Alert;
  atRisk: AtRisk | null;
  /** The queued withdrawal's amount and time left, when the vault queue has been read. */
  queuedBody: string | null;
  /** Which vault a vault alert is about, so repeated cards of one kind can be told apart. */
  place: string | null;
  action: AlertCardProps['action'] | undefined;
  now: number;
  onOpen: (key: string) => void;
  onUndo: (key: string) => void;
}

const AlertItem = memo(function AlertItem({
  alert,
  atRisk,
  queuedBody,
  place,
  action,
  now,
  onOpen,
  onUndo,
}: AlertItemProps) {
  const view = presentAlert(alert, atRisk);
  const revokeCard = alert.kind === 'contract_hacked' && action?.icon === 'revoke';
  const variant = variantOf(alert);
  const until = alert.expectedUntilMs;
  return (
    <Animated.View entering={segmentEnter} style={styles.item}>
      <AlertCard
        variant={variant}
        title={view.title}
        body={
          revokeCard
            ? atRisk === null
              ? alertsCopy.red.bodyRevokeUnknown
              : alertsCopy.red.bodyRevoke(atRisk.amount, atRisk.symbol)
            : (queuedBody ?? view.body)
        }
        time={shortAge(alert.lastSeenMs, now)}
        repeats={alert.count}
        {...(variant === 'expected' && until !== null
          ? { note: alertsCopy.expectedUntil(formatAbsolute(until)) }
          : place === null
            ? {}
            : { note: `${place} · ${formatAbsolute(alert.lastSeenMs)}` })}
        {...(action === undefined ? {} : { action })}
        testID={`alert-card-${alert.key}`}
        onOpen={() => {
          onOpen(alert.key);
        }}
      />
      {variant === 'expected' ? (
        <Button
          label={alertsCopy.undo}
          variant="ghost"
          size="sm"
          onPress={() => {
            onUndo(alert.key);
          }}
          testID={`alert-undo-${alert.key}`}
        />
      ) : null}
    </Animated.View>
  );
});

/** The alert center: what needs attention first, what was seen after, and whether Vigil can see. */
export function AlertsScreen({
  account,
  onOpenAlert,
  onReviewApprovals,
  onOpenSettings,
  onOpenActivity,
  onBack,
}: AlertsScreenProps) {
  const wallet = useWallet();
  const { data, state, controller } = useAlerts();
  const activity = useActivity(account.address);
  const status = useProtectionStatus();
  const { permission, openSettings } = useNotificationPermission();
  const delayNoteDismissed = useStore(wallet.persona, (value) => value.delayNoteDismissed);
  const [prompting, setPrompting] = useState(false);
  const [promptLater, setPromptLater] = useState(false);
  const [tab, setTab] = useState<Tab>('all');
  const [guardianSheet, setGuardianSheet] = useState(false);
  const [limiting, setLimiting] = useState<ApprovalRow | null>(null);
  const accounts = useAccounts();
  const names =
    accounts.status === 'ready' ? accounts.accounts.map((entry) => entry.name) : [account.name];
  const approvals = approvalsController(wallet, account);
  const approvalState = useStore(approvals.state, (value) => value);
  const limitName =
    limiting === null
      ? ''
      : nameOf({
          address: limiting.spender,
          chainId: limiting.chainId,
          role: 'spender',
        }).toLowerCase();
  const limitedNotice = approvalState.notice?.kind === 'limited' ? approvalState.notice : null;
  const now = wallet.nowMs();
  const { notifications } = wallet.alerts;

  // Asked in context, once per visit: the system only prompts while it still will.
  useEffect(() => {
    let live = true;
    void notifications?.permission().then((value) => {
      if (live && value === 'ask') setPrompting(true);
    });
    return () => {
      live = false;
    };
  }, [notifications]);

  const open = groupVaultChanges(openAlerts(data));
  const seen = groupVaultChanges(handledAlerts(data));
  const entries = useMemo<Entry[]>(
    () => [
      ...(tab === 'activity' ? [] : open.map((alert): Entry => ({ kind: 'alert', alert }))),
      ...(tab === 'activity' || seen.length === 0 ? [] : [{ kind: 'header' } as const]),
      ...(tab === 'activity' ? [] : seen.map((alert): Entry => ({ kind: 'alert', alert }))),
      ...(tab === 'security' || (tab === 'all' && activity.entries.length === 0)
        ? []
        : [{ kind: 'activity' } as const]),
    ],
    [open, seen, tab, activity.entries.length],
  );

  const { state: vaultState } = useVaultsSnapshot();
  const vaults = vaultState.status === 'ready' ? vaultState.snapshot : null;
  // A vault's name does not go stale, so a failed newest read still names it from the last good
  // one. Unlock times do, so they keep waiting for a fresh read.
  const namedVaults =
    vaultState.status === 'ready'
      ? vaultState.snapshot
      : vaultState.status === 'error'
        ? vaultState.last
        : null;
  const book = useStore(wallet.book.store, (value) => value.book);
  const atRisk = useAtRisk(
    account,
    open,
    approvalState.chains.flatMap((view) => view.rows),
  );

  const failedFirst = !state.loaded && state.feed !== 'ok' && data.items.length === 0;
  const loading = !state.loaded && state.checking && data.items.length === 0;
  const phase = useSlowOp({ running: loading });

  useEffect(() => {
    void approvals.load();
  }, [approvals]);

  // The button only starts the same review the detail screen starts: the signer's own sheet shows
  // what is signed, and a refusal sends the user to the detail, which explains it.
  const revokeFromCard = async (alert: Alert) => {
    const [next] = orderByExposure(
      rowsForAlert(
        approvalState.chains.flatMap((view) => view.rows),
        alert,
      ),
      null,
    );
    if (next === undefined) return;
    await approvals.revoke(next);
    const left = rowsForAlert(
      approvals.state.get().chains.flatMap((view) => view.rows),
      alert,
    );
    if (approvals.state.get().notice !== null) onOpenAlert(alert.key);
    else if (left.length === 0) await controller.acknowledge(alert.key, false);
  };

  const limitFor = async (alert: Alert, row: ApprovalRow, amount: bigint) => {
    await approvals.limit(row, amount);
    if (approvals.state.get().notice?.kind === 'limited') {
      await controller.acknowledge(alert.key, false);
    }
  };

  const actionFor = (alert: Alert): AlertCardProps['action'] | undefined => {
    if (alert.state !== 'open') return undefined;
    if (alert.kind === 'unlimited_approval') {
      const row = approvalState.chains
        .flatMap((view) => view.rows)
        .find(
          (candidate) =>
            candidate.chainId === alert.chainId &&
            candidate.standard === 'erc20' &&
            candidate.token.toLowerCase() === alert.token?.toLowerCase() &&
            candidate.spender.toLowerCase() === alert.address.toLowerCase(),
        );
      if (row === undefined) return undefined;
      const suggestion =
        row.decimals === null
          ? null
          : suggestLimit(
              activity.entries,
              { chainId: alert.chainId, spender: alert.address, token: row.token },
              now,
            );
      const busy = approvalState.revoking.has(row.key);
      return {
        label: busy
          ? alertsCopy.unlimited.limiting
          : suggestion === null || row.decimals === null
            ? alertsCopy.unlimited.chooseLimit
            : alertsCopy.unlimited.limitTo(formatTokenList(suggestion, row.decimals), row.symbol),
        busy,
        onPress: () => {
          if (suggestion === null) setLimiting(row);
          else void limitFor(alert, row, suggestion);
        },
      };
    }
    if (alert.kind === 'vault_withdrawal_queued') {
      return {
        label: alertsCopy.vault.cancelGuardian,
        icon: 'guardian',
        tone: 'soft',
        onPress: () => {
          setGuardianSheet(true);
        },
      };
    }
    if (alert.kind !== 'contract_hacked' || alert.role !== 'spender') return undefined;
    const rows = rowsForAlert(
      approvalState.chains.flatMap((view) => view.rows),
      alert,
    );
    if (rows.length === 0) return undefined;
    const busy = rows.some((row) => approvalState.revoking.has(row.key));
    return {
      label: busy ? alertsCopy.revokingOn(chainById(alert.chainId).name) : alertsCopy.revokeOneTap,
      icon: 'revoke',
      busy,
      onPress: () => {
        void revokeFromCard(alert);
      },
    };
  };

  const refresh = useCallback(() => {
    void controller.refresh('pull');
  }, [controller]);
  const undo = useCallback(
    (key: string) => {
      controller.undoExpected(key);
    },
    [controller],
  );

  const banner = protectionBanner(status, { networkName: networkNameOf });
  const showDelayNote =
    Platform.OS === 'ios' &&
    status.notices.includes('ios_wakes_best_effort') &&
    !delayNoteDismissed;

  const runBanner = () => {
    if (banner === null) return;
    if (banner.action === 'retry') refresh();
    else if (banner.action === 'turn-on') openSettings();
    else onOpenSettings();
  };

  const header = (
    <View testID="alerts-header" style={styles.header}>
      {/* A limited state has its own banner below, so the row would say the same thing twice. */}
      {banner === null ? (
        <WatchLine status={status} names={names} nowMs={now} testID="alerts-status" />
      ) : null}
      <SegmentedControl
        label={alertsCopy.tabs.label}
        value={tab}
        onChange={setTab}
        options={tabs.map((key) => ({
          key,
          label: alertsCopy.tabs[key],
          testID: `alerts-tab-${key}`,
        }))}
        testID="alerts-tabs"
      />
      {showDelayNote ? (
        <Banner
          variant="delay-note"
          title={alertsCopy.delayNote.title}
          message={alertsCopy.delayNote.message}
          onDismiss={() => {
            wallet.persona.set((value) => ({ ...value, delayNoteDismissed: true }));
          }}
          testID="alerts-delay-note"
        />
      ) : null}
      {permission === 'settings' ? (
        <View testID="alerts-permission">
          <PermissionState variant="notifications-denied" onAction={openSettings} />
        </View>
      ) : permission === 'ask' && promptLater ? (
        <Banner
          variant="permission"
          title={alertsCopy.notificationsOff.title}
          message={alertsCopy.notificationsOff.message}
          actionLabel={alertsCopy.notificationsOff.action}
          onAction={() => {
            setPrompting(true);
          }}
          testID="alerts-notifications-banner"
        />
      ) : null}
      {banner === null ? null : (
        <Banner
          variant={banner.variant}
          title={banner.title}
          message={banner.message}
          {...(banner.action === 'details'
            ? {}
            : { actionLabel: banner.actionLabel, onAction: runBanner })}
          testID="alerts-protection-banner"
        />
      )}
      {approvalState.notice?.kind === 'limit-failed' ? (
        <Banner
          variant="danger"
          title={alertsCopy.unlimited.failed.title}
          message={alertsCopy.unlimited.failed.body}
          testID="alerts-limit-failed"
        />
      ) : null}
      {state.gap ? (
        <Banner
          variant="warning"
          title={alertsCopy.missed.title}
          message={alertsCopy.missed.body}
          actionLabel={alertsCopy.missed.action}
          onAction={() => {
            controller.dismissGap();
            onReviewApprovals();
          }}
          testID="alerts-gap"
        />
      ) : null}
    </View>
  );

  const empty = failedFirst ? (
    <EmptyState
      mood="warn"
      title={alertsCopy.loadError.message}
      body=""
      actionLabel={alertsCopy.loadError.retry}
      onAction={refresh}
      testID="alerts-error"
    />
  ) : loading ? (
    <View
      testID="alerts-loading"
      style={styles.skeletons}
      accessible
      accessibilityState={{ busy: true }}
      accessibilityLabel={alertsCopy.slow.loading}
    >
      {Array.from({ length: skeletonCards }, (_, at) => (
        <Skeleton key={at} width="100%" height={skeletonHeight} radius="lg" />
      ))}
      <ProgressLine
        phase={phase}
        align="stacked"
        words={alertsCopy.slow.loading}
        stuckWords={alertsCopy.loadError.message}
        actions={[{ label: alertsCopy.loadError.retry, onPress: refresh }]}
      />
    </View>
  ) : (
    <EmptyState
      mood="happy"
      title={alertsCopy.empty.title}
      body={alertsCopy.empty.body}
      testID="alerts-empty"
    />
  );

  return (
    <Screen
      title={alertsCopy.title}
      heading="large"
      onBack={onBack}
      {...(failedFirst || loading
        ? {}
        : {
            barCentre:
              open.length > 0 ? (
                <GuardPill
                  tone="danger"
                  label={alertsCopy.pill.needsYou(open.length)}
                  testID="alerts-pill"
                />
              ) : status.level === 'protected' ? (
                <GuardPill tone="safe" label={alertsCopy.pill.clear} testID="alerts-pill" />
              ) : (
                // Nothing open is not "all clear" while protection is limited, offline or unchecked.
                <ProtectionPill level={status.level} testID="alerts-pill" />
              ),
          })}
      trailing={
        <IconButton
          icon="settings"
          label={alertsCopy.settingsLabel}
          onPress={onOpenSettings}
          testID="alerts-settings"
        />
      }
    >
      <ScreenList
        testID="alerts-list"
        data={entries}
        keyExtractor={(entry) =>
          entry.kind === 'header'
            ? 'seen-header'
            : entry.kind === 'activity'
              ? 'activity'
              : entry.alert.key
        }
        renderItem={({ item }) =>
          item.kind === 'header' ? (
            <SectionHeader title={alertsCopy.seenHeader} />
          ) : item.kind === 'activity' ? (
            <AlertActivity
              entries={activity.entries}
              nowMs={now}
              showEmpty={tab === 'activity'}
              onOpen={onOpenActivity}
            />
          ) : (
            <AlertItem
              alert={item.alert}
              atRisk={atRisk.get(item.alert.key) ?? null}
              queuedBody={
                item.alert.kind === 'vault_withdrawal_queued'
                  ? queuedWithdrawalBody(item.alert, vaults, Math.floor(now / 1000))
                  : null
              }
              place={
                item.alert.role === 'vault' && item.alert.kind !== 'vault_withdrawal_queued'
                  ? (vaultPlace(item.alert, namedVaults) ?? vaultPlaceFromBook(item.alert, book))
                  : null
              }
              action={actionFor(item.alert)}
              now={now}
              onOpen={onOpenAlert}
              onUndo={undo}
            />
          )
        }
        ListHeaderComponent={header}
        ListEmptyComponent={empty}
        refreshing={state.checking && !loading}
        onRefresh={() => {
          refresh();
          void activity.refresh();
        }}
      />
      <Sheet
        visible={guardianSheet}
        title={copy.vault.cancelSheetTitle}
        onDismiss={() => {
          setGuardianSheet(false);
        }}
        actions={
          <Button
            label={copy.vault.cancelSheetOk}
            width="full"
            onPress={() => {
              setGuardianSheet(false);
            }}
            testID="alerts-guardian-ok"
          />
        }
        testID="alerts-guardian-sheet"
      >
        <AppText variant="body">{copy.vault.cancelSheetBody}</AppText>
      </Sheet>
      {limiting === null ? null : (
        <LimitSheet
          question={{
            requester: { kind: 'dapp', domain: limitName, verified: false },
            chainId: limiting.chainId,
            token: limiting.token,
            spender: limiting.spender,
            symbol: limiting.symbol,
            decimals: limiting.decimals,
            stated: null,
            balance: null,
            isBroad: (amount) =>
              coreIsBroadGrant(limiting.chainId, limiting.token, amount, limiting.decimals),
          }}
          onAnswer={(choice) => {
            const row = limiting;
            setLimiting(null);
            const alert = data.items.find(
              (item) =>
                item.kind === 'unlimited_approval' &&
                item.chainId === row.chainId &&
                item.address.toLowerCase() === row.spender.toLowerCase(),
            );
            if (choice?.kind === 'exact' && alert !== undefined) {
              void limitFor(alert, row, choice.amount);
            }
          }}
        />
      )}
      <Toast
        visible={limitedNotice !== null}
        caption={alertsCopy.unlimited.toastCaption}
        trailing={alertsCopy.unlimited.toastDone}
        message={
          limitedNotice === null
            ? ''
            : alertsCopy.unlimited.toastLine(
                nameOf({
                  address: limitedNotice.spender,
                  chainId: limitedNotice.chainId,
                  role: 'spender',
                }),
                limitedNotice.decimals === null
                  ? limitedNotice.symbol
                  : `${formatTokenList(limitedNotice.amount, limitedNotice.decimals)} ${limitedNotice.symbol}`,
              )
        }
        {...(limitedNotice === null
          ? {}
          : {
              logo: (
                <TokenAvatar
                  size="toast"
                  symbol={limitedNotice.symbol}
                  {...avatarLogos(limitedNotice.chainId, limitedNotice.token, limitedNotice.symbol)}
                />
              ),
            })}
        onDismiss={() => {
          approvals.dismissNotice();
        }}
      />
      <NotificationPrePrompt
        visible={prompting}
        onDone={(outcome) => {
          setPrompting(false);
          if (outcome === 'later') setPromptLater(true);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  // 14 between the lines before the tabs. No negative top margin: this is the first thing in a
  // scroll view, which clips whatever is pulled above its edge.
  header: { gap: theme.space['3.5'], paddingBottom: theme.space['3'] },
  item: { gap: theme.space['1'], alignItems: 'stretch', paddingBottom: theme.space['3'] },
  skeletons: { gap: theme.space['3'] },
});

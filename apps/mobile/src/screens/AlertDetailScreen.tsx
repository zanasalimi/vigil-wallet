import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { getAddress, isAddressEqual } from 'viem';

import { chainExposureDeps, readExposure, type ExposureRead } from '../alerts/exposure';
import { approvalRecordsOf } from '../alerts/records';
import { nameOf, presentAlert, victimsOf } from '../alerts/present';
import { atRiskFiat } from '../alerts/atRiskFiat';
import { revokeFeeText } from '../alerts/revokeFee';
import { revokeLink } from '../alerts/revokeLink';
import { queuedWithdrawalBody, vaultPlace, vaultPlaceFromBook } from '../alerts/vaultQueued';
import { useVaultsSnapshot } from '../vaultbook/context';
import { headline, orderByExposure, rowsForAlert } from '../alerts/revokePlan';
import { openAlerts } from '../alerts/state';
import { useAlerts } from '../alerts/useAlerts';
import { ageText, isUnlimited, shortAddress } from '../approvals/rows';
import { freshnessOf, priceFor } from '../prices/prices';
import { spenderName } from '../approvals/spenderName';
import { approvalsController } from '../approvals/useApprovals';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { GuardianMark } from '../components/GuardianMark';
import { haptic } from '../components/haptics';
import { Icon, type IconName } from '../components/Icon';
import { rowDenseHeight, tokenLogoSizeSmall } from '../components/metrics';
import { MorphText } from '../components/MorphText';
import { useShake } from '../components/motion';
import { ProgressLine } from '../components/ProgressLine';
import { Row } from '../components/Row';
import { WalletChip } from '../components/WalletChip';
import type { Wallet } from '../../modules/signer';
import { chipOf } from '../wallet/chipOf';
import { SectionHeader } from '../components/SectionHeader';
import { Sheet } from '../components/Sheet';
import { TokenAvatar } from '../components/TokenAvatar';
import { avatarLogos } from '../tokens/logos';
import { useSlowOp } from '../components/useSlowOp';
import { chainById, nativeInfo, supportedChains } from '../chains/chains';
import { alertsCopy } from '../copy/alerts';
import { componentCopy } from '../copy/components';
import { copy } from '../copy/copy';
import { formatTokenList } from '../money/amount';
import { withSystemUi } from '../shell/systemUi';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatUpdated } from '../time/time';
import { useSettings, useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { enabledChains, setActiveChain, setMode } from '../wallet/settings';
import { noticeText } from './ApprovalsView';
import { Screen } from './Screen';

export interface AlertDetailScreenProps {
  account: WalletAccount;
  /** The wallet the account came from. A watched one cannot revoke, so the action is left out. */
  walletShown?: Wallet | null;
  alertKey: string;
  onBack: () => void;
  /** Opens another alert, for the banner that says a new one arrived. */
  onOpenAlert: (key: string) => void;
  /** Where a revoke that is slow to confirm can be checked later. */
  onOpenActivity: () => void;
  /** Opens Receive, for the account that has no coin on the network to pay the fee. */
  onAddFunds: () => void;
}

// The ladder in the spec has one more step than the shared hook: after five seconds the words
// say the wait is the network's, not the phone's.
const networkWordsAfterMs = 5000;

function useElapsed(active: boolean, ms: number, attempt: number): boolean {
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    setElapsed(false);
    if (!active) return;
    const timer = setTimeout(() => {
      setElapsed(true);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [active, ms, attempt]);
  return elapsed;
}

/**
 * One alert. A Red alert on a contract the persona approved takes the whole screen, because it
 * may mean funds are at risk; everything else is a calmer detail with the same actions.
 */
export function AlertDetailScreen({
  account,
  walletShown = null,
  alertKey,
  onBack,
  onOpenAlert,
  onOpenActivity,
  onAddFunds,
}: AlertDetailScreenProps) {
  const wallet = useWallet();
  const { mode } = useSettings();
  const { data, controller } = useAlerts();
  const approvals = approvalsController(wallet, account);
  const approvalState = useStore(approvals.state, (value) => value);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const sent = useStore(wallet.persona, (value) => value.sent);
  const alert = data.items.find((item) => item.key === alertKey) ?? null;
  const [read, setRead] = useState<ExposureRead | null>(null);
  const [reading, setReading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [guardianSheet, setGuardianSheet] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [done, setDone] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const shaker = useShake();
  const { shake } = shaker;
  const refused = approvalState.notice?.kind === 'revoke-failed';
  // A refused revoke answers with the kit's "no": the head shakes once and the phone says so.
  useEffect(() => {
    if (!refused) return;
    shake();
    haptic('error');
  }, [refused, shake]);
  // Alerts that were already there when this one opened are not news.
  const seenAtOpen = useRef<ReadonlySet<string>>(new Set(data.items.map((item) => item.key)));

  const chain = useMemo(
    () => supportedChains.find((item) => item.id === alert?.chainId) ?? null,
    [alert?.chainId],
  );
  const enabled = enabledChains(wallet.settings.get()).some((item) => item.id === alert?.chainId);

  const rows = useMemo(
    () =>
      alert === null
        ? []
        : orderByExposure(
            rowsForAlert(
              approvalState.chains.flatMap((view) => view.rows),
              alert,
            ),
            read,
          ),
    [alert, approvalState.chains, read],
  );

  const reread = useMemo(
    () => async () => {
      if (alert === null || chain === null || alert.role !== 'spender') return null;
      setReading(true);
      const deps = chainExposureDeps(
        wallet.access,
        chain,
        account.address,
        Math.floor(wallet.nowMs() / 1000),
      );
      const result = await readExposure(
        deps,
        approvalRecordsOf(wallet.persona.get(), alert, account.address),
      );
      setRead(result);
      setReading(false);
      return result;
    },
    [alert, chain, wallet, account.address],
  );

  useEffect(() => {
    void reread();
  }, [reread]);

  useEffect(() => {
    void approvals.load();
  }, [approvals]);

  const prices = useStore(wallet.prices, (value) => value);
  const { state: vaultState } = useVaultsSnapshot();
  const book = useStore(wallet.book.store, (value) => value.book);
  const vaultNames =
    vaultState.status === 'ready'
      ? vaultState.snapshot
      : vaultState.status === 'error'
        ? vaultState.last
        : null;
  const [revokeFee, setRevokeFee] = useState<string | null>(null);
  const revocable = alert?.role === 'spender' ? alert.state === 'open' : false;
  useEffect(() => {
    // Testnet coins have no price. OP-stack and Arbitrum fees add a layer-one data charge this
    // estimate cannot see, so a dollar figure there would read low; they get no figure at all.
    if (!revocable || chain?.mode !== 'mainnet' || chain.feeModel !== 'standard') {
      setRevokeFee(null);
      return;
    }
    let live = true;
    const reader = wallet.access.display(chain, 1)[0];
    if (reader === undefined) return;
    void Promise.all([reader.head(), reader.priorityFee()])
      .then(([head, priorityFee]) => {
        if (!live || head.baseFeePerGas === null) return;
        const price =
          prices === null || freshnessOf(prices.asOfMs, wallet.nowMs()) === 'unavailable'
            ? undefined
            : priceFor(prices, chain.id, null);
        setRevokeFee(
          revokeFeeText({
            baseFee: head.baseFeePerGas,
            priorityFee,
            priceUsdE18: price?.usdE18 ?? null,
          }),
        );
      })
      .catch(() => {
        if (live) setRevokeFee(null);
      });
    return () => {
      live = false;
    };
  }, [revocable, chain, wallet, prices]);

  const revoking = approvalState.revoking.size > 0;
  const phase = useSlowOp({ running: revoking, attempt });
  const networkWords = useElapsed(revoking, networkWordsAfterMs, attempt);

  if (alert === null) {
    return (
      <Screen onBack={onBack}>
        <EmptyState
          title={alertsCopy.detail.gone.title}
          body={alertsCopy.detail.gone.body}
          actionLabel={alertsCopy.detail.gone.back}
          onAction={onBack}
          testID="alert-missing"
        />
      </Screen>
    );
  }

  const spender = alert.role === 'spender';
  const atRisk = headline(rows, read);
  const hacked = alert.kind === 'contract_hacked' && spender;
  const name = nameOf(alert);
  const knownName = spenderName(alert.address, alert.chainId);
  const symbol = rows[0]?.symbol ?? alertsCopy.atRisk;
  const view = presentAlert(alert, atRisk);
  const title = hacked
    ? alertsCopy.detail.hackedTitle(knownName ?? alertsCopy.detail.unnamedApp)
    : view.title;
  const unlimitedAlert = alert.kind === 'unlimited_approval' && spender;
  const appName = knownName ?? alertsCopy.detail.unnamedApp;
  const body = hacked
    ? rows[0] === undefined
      ? alertsCopy.detail.hackedBodyUnknown(appName, revokeFee)
      : alertsCopy.detail.hackedBody(appName, rows[0].symbol, revokeFee)
    : unlimitedAlert
      ? alertsCopy.detail.unlimitedDo(appName)
      : alert.kind === 'vault_withdrawal_queued'
        ? (queuedWithdrawalBody(
            alert,
            vaultState.status === 'ready' ? vaultState.snapshot : null,
            Math.floor(wallet.nowMs() / 1000),
          ) ?? view.body)
        : view.body;
  const happened = hacked
    ? alertsCopy.detail.hackedWhat(appName, victimsOf(alert))
    : unlimitedAlert
      ? alertsCopy.detail.unlimitedWhat(appName, symbol)
      : null;
  const critical = alert.level === 'red';
  const open = alert.state === 'open';
  const removed = alert.state === 'resolved';
  const now = wallet.nowMs();
  const remaining = rows.filter((row) => {
    const item = read?.items.find(
      (candidate) =>
        candidate.record.token.toLowerCase() === row.token.toLowerCase() &&
        isAddressEqual(candidate.record.spender, row.spender),
    );
    return item === undefined || item.exposed === null || item.exposed > 0n;
  });
  const alreadyRemoved =
    spender &&
    open &&
    enabled &&
    !reading &&
    read !== null &&
    !read.live &&
    !read.unknown &&
    remaining.length === 0;
  const next = remaining[0];
  const notice = approvalState.notice;
  const link = removed ? revokeLink(sent, alert) : null;
  const newer = openAlerts(data).find((item) => !seenAtOpen.current.has(item.key));

  const revoke = async () => {
    if (next === undefined) return;
    await approvals.revoke(next);
    const result = await reread();
    setDone((count) => count + 1);
    if (result !== null && !result.live && !result.unknown) {
      await controller.acknowledge(alert.key, false);
    }
  };

  const handle = async () => {
    const outcome = await controller.acknowledge(alert.key, false);
    if (outcome === 'still-active') setAsking(true);
    else onBack();
  };

  const networkName = chainById(alert.chainId).name;
  const place =
    alert.role === 'vault'
      ? (vaultPlace(alert, vaultNames) ?? vaultPlaceFromBook(alert, book))
      : null;
  const nativeSymbol = nativeInfo(chainById(alert.chainId)).symbol;
  const noGas = notice?.kind === 'short-of-fee';
  const offlineNotice = offline || notice?.kind === 'revoke-offline';
  const failure =
    notice?.kind === 'not-revocable' ||
    notice?.kind === 'revoked' ||
    notice?.kind === 'sources-disagree'
      ? noticeText(notice)
      : null;

  const label = revoking
    ? alertsCopy.detail.revoking
    : remaining.length > 1 && done > 0
      ? alertsCopy.revokeOf(done + 1, done + remaining.length)
      : alertsCopy.detail.revokeAccess;
  const watched = walletShown !== null && !walletShown.canSign;
  const chip = chipOf(walletShown);
  const showRevoke =
    !watched && spender && open && !alreadyRemoved && (remaining.length > 0 || !enabled);

  return (
    <Screen title={alertsCopy.detail.title} onBack={onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        style={styles.scroll}
        testID="alert-scroll"
      >
        {newer === undefined ? null : (
          <Banner
            variant="info"
            title={alertsCopy.newAlert.message}
            message={presentAlert(newer, null).title}
            actionLabel={alertsCopy.newAlert.view}
            onAction={() => {
              onOpenAlert(newer.key);
            }}
            testID="alert-new"
          />
        )}
        <Animated.View style={[styles.hero, shaker.style]} testID="alert-hero">
          <GuardianMark
            size="sheet"
            mood={removed ? 'ok' : critical ? 'alarm' : 'warn'}
            decorative
          />
          <MorphText variant="title-2" style={styles.center} accessibilityRole="header">
            {removed ? alertsCopy.detail.safeTitle : title}
          </MorphText>
          <AppText variant="footnote" color="secondary" testID="alert-when">
            {place === null
              ? `${formatUpdated(alert.lastSeenMs, now)} · ${networkName}`
              : `${place} · ${formatUpdated(alert.lastSeenMs, now)}`}
          </AppText>
        </Animated.View>

        {happened === null ? null : (
          <>
            <SectionHeader title={alertsCopy.detail.whatHappened} />
            <AppText variant="body" color="secondary" style={styles.inset} testID="alert-happened">
              {happened}
            </AppText>
          </>
        )}
        {spender ? (
          <View style={styles.card} testID="alert-at-risk">
            {rows.length === 0 && !reading ? (
              <AppText variant="subhead" color="secondary">
                {alertsCopy.atRiskUnknown}
              </AppText>
            ) : (
              rows.map((row) => {
                const item = read?.items.find(
                  (candidate) => candidate.record.token.toLowerCase() === row.token.toLowerCase(),
                );
                const exposed = item?.exposed ?? null;
                const logos = avatarLogos(row.chainId, row.token, row.symbol);
                const known = exposed !== null && row.decimals !== null;
                const fiat = atRiskFiat({
                  exposed,
                  decimals: row.decimals,
                  chainId: row.chainId,
                  token: row.token,
                  prices,
                  mode,
                  nowMs: now,
                });
                return (
                  <Row
                    key={row.key}
                    variant="token"
                    dense
                    surface="card"
                    title={alertsCopy.atRisk}
                    subtitle={
                      alertsCopy.detail.given(
                        isUnlimited(row),
                        ageText(row.approvedAtMs, now) || null,
                      ) || row.symbol
                    }
                    value={
                      known
                        ? `${formatTokenList(exposed, row.decimals ?? 0)} ${row.symbol}`
                        : alertsCopy.atRiskUnknown
                    }
                    {...(fiat === null ? {} : { subValue: fiat })}
                    leading={
                      <TokenAvatar
                        symbol={row.symbol}
                        size="sm"
                        surface="card"
                        {...(logos.logo === undefined ? {} : { logo: logos.logo })}
                        {...(logos.networkLogo === undefined
                          ? {}
                          : { networkLogo: logos.networkLogo })}
                      />
                    }
                    testID={`alert-risk-${row.key}`}
                  />
                );
              })
            )}
            <Row
              variant="token"
              dense
              surface="card"
              title={alertsCopy.detail.canSpend}
              subtitle={alertsCopy.detail.spender(appName, shortAddress(getAddress(alert.address)))}
              leading={<DetailPlate icon="approvals" />}
              testID="alert-spender"
            />
            {chip === null ? null : (
              <View style={styles.walletRow} testID="alert-wallet">
                <DetailPlate icon="wallet" />
                <AppText variant="callout" weight="600" style={styles.grow}>
                  {alertsCopy.detail.yourWallet}
                </AppText>
                <View style={styles.chipSlot} testID="alert-wallet-chip-slot">
                  <WalletChip {...chip} testID="alert-wallet-chip" />
                </View>
              </View>
            )}
          </View>
        ) : null}

        <SectionHeader title={alertsCopy.detail.whatToDo} />
        <AppText variant="body" color="secondary" style={styles.inset} testID="alert-todo">
          {removed ? alertsCopy.detail.removedBody(appName, symbol) : body}
        </AppText>

        {removed ? (
          <View style={styles.result} testID="alert-removed">
            <AppText variant="headline">{alertsCopy.detail.removed}</AppText>
            {link === null ? null : (
              <Button
                label={alertsCopy.detail.viewTransaction}
                variant="ghost"
                size="sm"
                width="auto"
                onPress={() => {
                  void withSystemUi(() => Linking.openURL(link));
                }}
                testID="alert-tx-link"
              />
            )}
          </View>
        ) : null}

        {alreadyRemoved ? (
          <AppText variant="subhead" color="secondary" testID="alert-already-removed">
            {alertsCopy.detail.alreadyRemoved}
          </AppText>
        ) : null}

        {failure === null ? null : (
          <AppText variant="subhead" style={styles.error} testID="alert-notice">
            {failure}
          </AppText>
        )}
        {notice?.kind === 'revoke-failed' ? (
          <Banner
            variant="danger"
            title={alertsCopy.detail.busy.title(networkName)}
            message={alertsCopy.detail.busy.body}
            testID="alert-notice"
          />
        ) : null}
        {offlineNotice && spender && open ? (
          <Banner
            variant="info"
            icon="wifiOff"
            title={alertsCopy.detail.offline.title}
            message={alertsCopy.detail.offline.body}
            testID="alert-offline"
          />
        ) : null}
        {noGas ? (
          <Banner
            variant="warning"
            icon="gas"
            title={alertsCopy.detail.noGas.title(nativeSymbol, networkName)}
            message={alertsCopy.detail.noGas.body(account.name, nativeSymbol, networkName)}
            actionLabel={alertsCopy.detail.noGas.action(nativeSymbol)}
            onAction={onAddFunds}
            testID="alert-no-gas"
          />
        ) : null}

        <ProgressLine
          phase={phase}
          words={networkWords ? alertsCopy.detail.waitingNetwork : alertsCopy.detail.removing}
          stuckWords={componentCopy.slowOp.stuck}
          actions={[
            {
              label: alertsCopy.detail.keepWaiting,
              onPress: () => {
                setAttempt((value) => value + 1);
              },
            },
            { label: alertsCopy.detail.checkLater, onPress: onOpenActivity },
          ]}
          testID="alert-progress"
        />

        <View style={styles.actions}>
          {showRevoke ? (
            enabled ? (
              <Button
                label={label}
                variant={critical ? 'destructive' : 'secondary'}
                width="full"
                state={revoking ? 'loading' : offlineNotice || noGas ? 'disabled' : 'default'}
                icon={
                  <Icon
                    name="revoke"
                    size={theme.size['icon-md']}
                    color={theme.color.action['on-destructive']}
                  />
                }
                onPress={() => {
                  void revoke();
                }}
                testID="alert-revoke"
              />
            ) : (
              <Button
                label={alertsCopy.switchNetwork(chainById(alert.chainId).name)}
                variant="secondary"
                width="full"
                onPress={() => {
                  const target = chainById(alert.chainId);
                  wallet.settings.set((value) =>
                    setActiveChain(setMode(value, target.mode), target.id),
                  );
                }}
                testID="alert-switch-network"
              />
            )
          ) : null}
          {open && alert.kind === 'vault_withdrawal_queued' ? (
            <Button
              label={alertsCopy.vault.cancelGuardian}
              width="full"
              onPress={() => {
                setGuardianSheet(true);
              }}
              testID="alert-cancel-guardian"
            />
          ) : null}
          {open && !showRevoke ? (
            <Button
              label={alertsCopy.detail.markSeen}
              variant="secondary"
              width="full"
              state={revoking ? 'disabled' : 'default'}
              onPress={() => {
                void handle();
              }}
              testID="alert-handle"
            />
          ) : null}
          {open && alert.level === 'caution' && alert.role !== 'vault' ? (
            <Button
              label={alertsCopy.expected}
              variant="ghost"
              width="full"
              onPress={() => {
                controller.markExpected(alert.key);
                onBack();
              }}
              testID="alert-expected"
            />
          ) : null}
        </View>

        <Row
          variant="setting"
          title={alertsCopy.detail.details}
          control="chevron"
          expanded={detailsOpen}
          onPress={() => {
            setDetailsOpen((value) => !value);
          }}
          testID="alert-details"
        />
        {detailsOpen ? (
          <View style={styles.technical} testID="alert-technical">
            <SectionHeader title={alertsCopy.detail.technical.network} />
            <AppText variant="body">{chainById(alert.chainId).name}</AppText>
            <SectionHeader
              title={
                alert.role === 'vault'
                  ? alertsCopy.detail.technical.vault
                  : alertsCopy.detail.technical.app
              }
            />
            <AppText variant="body" selectable>
              {alert.address}
            </AppText>
            {rows[0] === undefined ? null : (
              <>
                <SectionHeader title={alertsCopy.detail.technical.token} />
                <AppText variant="body" selectable>
                  {rows[0].token}
                </AppText>
              </>
            )}
            <SectionHeader title={alertsCopy.detail.technical.kind} />
            <AppText variant="body">{alertsCopy.detail.technical.kinds[alert.kind]}</AppText>
          </View>
        ) : null}
      </ScrollView>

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
            testID="alert-guardian-ok"
          />
        }
        testID="alert-guardian-sheet"
      >
        <AppText variant="body">{copy.vault.cancelSheetBody}</AppText>
      </Sheet>

      <Sheet
        visible={asking}
        title={alertsCopy.stillActive.title}
        onDismiss={() => {
          setAsking(false);
        }}
        actions={
          <>
            <Button
              label={alertsCopy.stillActive.revokeFirst}
              onPress={() => {
                setAsking(false);
              }}
              testID="alert-revoke-first"
            />
            <Button
              label={alertsCopy.stillActive.markHandled}
              variant="ghost"
              onPress={() => {
                setAsking(false);
                void controller.acknowledge(alert.key, true).then(onBack);
              }}
              testID="alert-mark-anyway"
            />
          </>
        }
      >
        <AppText variant="body" color="secondary">
          {alertsCopy.stillActive.body(name, symbol)}
        </AppText>
      </Sheet>
    </Screen>
  );
}

/** The round icon beside a fact in the card, sized like the token logo above it. */
function DetailPlate({ icon }: { icon: IconName }) {
  return (
    <View
      style={styles.plate}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name={icon} size={theme.size['icon-sm']} color={theme.color.text.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
  hero: { alignItems: 'center', gap: theme.space['3'], paddingTop: theme.space['2'] },
  center: { textAlign: 'center' },
  // Lines the paragraph up with the section label above it, which sits in by the same amount.
  inset: { paddingHorizontal: theme.space['1'] },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    padding: theme.space['4'],
    gap: theme.space['3'],
  },
  grow: { flex: 1 },
  result: { gap: theme.space['2'], alignItems: 'flex-start' },
  technical: { gap: theme.space['1'] },
  error: { color: theme.color.status.danger },
  actions: { gap: theme.space['2'] },
  scroll: { flex: 1 },
  chipSlot: { alignSelf: 'center', flexShrink: 1 },
  walletRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['3'],
    minHeight: rowDenseHeight,
  },
  plate: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    height: tokenLogoSizeSmall,
    justifyContent: 'center',
    width: tokenLogoSizeSmall,
  },
});

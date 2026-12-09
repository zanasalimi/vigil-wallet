import { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { isAddressEqual } from 'viem';

import { chainExposureDeps, readExposure, type ExposureRead } from '../alerts/exposure';
import { approvalRecordsOf } from '../alerts/records';
import { nameOf, presentAlert, victimsOf } from '../alerts/present';
import { headline, orderByExposure, rowsForAlert } from '../alerts/revokePlan';
import { useAlerts } from '../alerts/useAlerts';
import { approvalsController } from '../approvals/useApprovals';
import { noticeText } from './ApprovalsView';
import { useStore } from '../store/store';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { EmptyState } from '../components/EmptyState';
import { GuardianMark } from '../components/GuardianMark';
import { Sheet } from '../components/Sheet';
import { chainById, supportedChains } from '../chains/chains';
import { alertsCopy } from '../copy/alerts';
import { copy } from '../copy/copy';
import { formatTokenList } from '../money/amount';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { enabledChains, setActiveChain, setMode } from '../wallet/settings';
import { Screen } from './Screen';

export interface AlertDetailScreenProps {
  account: WalletAccount;
  alertKey: string;
  onBack: () => void;
}

/**
 * One alert. A Red alert on a contract the persona approved takes the whole screen, because it
 * may mean funds are at risk; everything else is a calmer detail with the same actions.
 */
export function AlertDetailScreen({ account, alertKey, onBack }: AlertDetailScreenProps) {
  const wallet = useWallet();
  const { data, controller } = useAlerts();
  const approvals = approvalsController(wallet, account);
  const approvalState = useStore(approvals.state, (value) => value);
  const offline = useStore(wallet.connectivity, (value) => value.offline);
  const alert = data.items.find((item) => item.key === alertKey) ?? null;
  const [read, setRead] = useState<ExposureRead | null>(null);
  const [reading, setReading] = useState(false);
  const [asking, setAsking] = useState(false);
  const [guardianSheet, setGuardianSheet] = useState(false);
  const [done, setDone] = useState(0);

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

  if (alert === null) {
    return (
      <Screen onBack={onBack}>
        <EmptyState
          icon="info"
          title={alertsCopy.empty.title}
          body={alertsCopy.empty.body}
          testID="alert-missing"
        />
      </Screen>
    );
  }

  const spender = alert.role === 'spender';
  const atRisk = headline(rows, read);
  const view = presentAlert(alert, atRisk);
  const victims = victimsOf(alert);
  const name = nameOf(alert);
  const symbol = rows[0]?.symbol ?? alertsCopy.atRisk;
  const hero = alert.level === 'red';
  const open = alert.state === 'open';
  const remaining = rows.filter((row) => {
    const item = read?.items.find(
      (candidate) =>
        candidate.record.token.toLowerCase() === row.token.toLowerCase() &&
        isAddressEqual(candidate.record.spender, row.spender),
    );
    return item === undefined || item.exposed === null || item.exposed > 0n;
  });
  const revoking = approvalState.revoking.size > 0;
  const next = remaining[0];
  const notice = approvalState.notice;

  const revoke = async () => {
    if (next === undefined) return;
    await approvals.revoke(next);
    const result = await reread();
    if (result !== null && !result.live && !result.unknown) {
      setDone((count) => count + 1);
      await controller.acknowledge(alert.key, false);
    } else {
      setDone((count) => count + 1);
    }
  };

  const handle = async () => {
    const outcome = await controller.acknowledge(alert.key, false);
    if (outcome === 'still-active') setAsking(true);
    else onBack();
  };

  const label =
    remaining.length > 1 && done > 0
      ? alertsCopy.revokeOf(done + 1, done + remaining.length)
      : alertsCopy.revokeNow;

  return (
    <Screen onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <GuardianMark size="lg" mood={hero ? 'alarm' : 'warn'} decorative />
          <AppText variant="title-1" style={styles.center} accessibilityRole="header">
            {view.title}
          </AppText>
          <AppText variant="body" color="secondary" style={styles.center}>
            {view.body}
          </AppText>
        </View>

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
                return (
                  <View key={row.key} style={styles.line}>
                    <View style={styles.grow}>
                      <AppText variant="callout" weight="600">
                        {alertsCopy.atRisk}
                      </AppText>
                      <AppText variant="footnote" color="secondary">
                        {row.symbol}
                      </AppText>
                    </View>
                    <AppText variant="callout" weight="600">
                      {exposed === null || row.decimals === null
                        ? alertsCopy.atRiskUnknown
                        : `${formatTokenList(exposed, row.decimals)} ${row.symbol}`}
                    </AppText>
                  </View>
                );
              })
            )}
            {victims === null ? null : (
              <AppText variant="footnote" color="secondary" testID="alert-victims">
                {alertsCopy.fromWallets(victims)}
              </AppText>
            )}
          </View>
        ) : null}

        {notice === null ? null : (
          <AppText variant="subhead" style={styles.error} testID="alert-notice">
            {notice.kind === 'revoke-failed'
              ? alertsCopy.revokeFailed(name, symbol)
              : noticeText(notice)}
          </AppText>
        )}
        {offline && spender && open ? (
          <AppText variant="subhead" color="secondary" testID="alert-offline">
            {copy.approvals.offline}
          </AppText>
        ) : null}
      </ScrollView>

      <View style={styles.actions}>
        {spender && open && (remaining.length > 0 || !enabled) ? (
          enabled ? (
            <Button
              label={label}
              variant="destructive"
              width="full"
              state={revoking ? 'loading' : offline ? 'disabled' : 'default'}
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
        {open ? (
          <Button
            label={alertsCopy.handle}
            variant={spender && remaining.length > 0 ? 'ghost' : 'secondary'}
            width="full"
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

const styles = StyleSheet.create({
  content: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['6'],
    gap: theme.space['4'],
  },
  hero: { alignItems: 'center', gap: theme.space['3'], paddingTop: theme.space['2'] },
  center: { textAlign: 'center' },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.lg,
    padding: theme.space['4'],
    gap: theme.space['3'],
  },
  line: { flexDirection: 'row', alignItems: 'center', gap: theme.space['3'] },
  grow: { flex: 1 },
  error: { color: theme.color.status.danger },
  actions: {
    paddingHorizontal: theme.space['screen-gutter'],
    paddingBottom: theme.space['4'],
    gap: theme.space['2'],
  },
});

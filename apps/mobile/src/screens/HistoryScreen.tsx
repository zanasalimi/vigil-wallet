import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Announce } from '../components/Announce';
import { liveRegion } from '../components/a11y';
import { AppText } from '../components/AppText';
import { Banner } from '../components/Banner';
import { Chip } from '../components/Chip';
import { Button } from '../components/Button';
import { RadioCard } from '../components/RadioCard';
import { Row } from '../components/Row';
import { Sheet } from '../components/Sheet';
import { chainById, nativeInfo } from '../chains/chains';
import { copy } from '../copy/copy';
import { filterEntries, type HistoryEntry, type HistoryFilter } from '../history/build';
import { useActivity } from '../history/useActivity';
import { formatTokenDetail } from '../money/amount';
import { executeSend } from '../send/execute';
import { coreRiskSubjects } from '../signing/riskSubjects';
import { reasonSummary } from '../signing/reasons';
import type { PreparedSend, SendDraft } from '../send/prepare';
import { planReplacement, type ReplaceKind, type ReplacementPlan } from '../send/replace';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { formatAbsolute } from '../time/time';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { ActivityList } from './ActivityList';
import { Screen } from './Screen';

export interface HistoryScreenProps {
  account: WalletAccount;
  onBack: () => void;
}

type Plan = Extract<ReplacementPlan, { ok: true }>;
interface Replacing {
  entry: HistoryEntry;
  kind: ReplaceKind;
  plan: Plan | null;
  failed: boolean;
}

export function HistoryScreen({ account, onBack }: HistoryScreenProps) {
  const wallet = useWallet();
  const activity = useActivity(account.address);
  const noteSeen = useStore(wallet.persona, (data) => data.historyNoteSeen);
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [showHidden, setShowHidden] = useState(false);
  const [selected, setSelected] = useState<HistoryEntry | null>(null);
  const [replacing, setReplacing] = useState<Replacing | null>(null);
  const [speed, setSpeed] = useState<'fast' | 'fastest'>('fast');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const now = wallet.nowMs();
  const plan = replacing?.plan ?? null;

  const shown = {
    ...activity,
    entries: filterEntries(
      showHidden ? [...activity.entries, ...activity.hidden] : activity.entries,
      filter,
    ),
  };

  async function startReplace(entry: HistoryEntry, kind: ReplaceKind) {
    const local = entry.local;
    if (local === null) return;
    setSelected(null);
    setSpeed('fast');
    setMessage(null);
    setReplacing({ entry, kind, plan: null, failed: false });
    const plan = await planReplacement(wallet.access, local, kind);
    setReplacing({ entry, kind, plan: plan.ok ? plan : null, failed: !plan.ok });
  }

  async function confirmReplace() {
    const plan = replacing?.plan ?? null;
    if (replacing === null || plan === null || replacing.entry.local === null) return;
    const local = replacing.entry.local;
    const prepared: PreparedSend = speed === 'fast' ? plan.fast : plan.fastest;
    const cancel = replacing.kind === 'cancel';
    const draft: SendDraft = {
      chain: chainById(local.chainId),
      from: local.from,
      recipient: cancel ? local.from : local.to,
      asset:
        local.token === null
          ? { kind: 'native' }
          : {
              kind: 'token',
              address: local.token,
              symbol: local.symbol,
              decimals: local.decimals,
              listed: true,
            },
      amount: cancel ? 0n : local.amount,
      recipientIsPlainAddress: true,
      cautions: prepared.cautions,
    };
    setBusy(true);
    const result = await executeSend(
      {
        access: wallet.access,
        signer: wallet.signer,
        persona: wallet.persona,
        nowMs: wallet.nowMs,
        verdict: wallet.backend.verdict,
        risk: wallet.backend.risk,
        riskSubjects: coreRiskSubjects,
      },
      {
        draft,
        prepared,
        signer: account.signer,
        recipientName: null,
        symbol: local.symbol,
        decimals: local.decimals,
        kind: cancel ? 'cancel' : local.kind === 'revoke' ? 'revoke' : 'speed-up',
        replaces: local.hash,
      },
    );
    setBusy(false);
    if (result.kind === 'sent') {
      setReplacing(null);
      void activity.refresh();
    } else if (result.kind !== 'cancelled') {
      setMessage(
        result.kind === 'unavailable'
          ? copy.send.signerUnavailable
          : result.kind === 'blocked'
            ? (reasonSummary(result.reasons) ?? copy.send.blocked)
            : result.kind === 'locked'
              ? copy.send.locked
              : copy.send.broadcastUnreachable,
      );
    }
  }

  const costOf = (prepared: PreparedSend, chainId: number) =>
    `${formatTokenDetail(prepared.maxTotalFee, 18)} ${nativeInfo(chainById(chainId)).symbol}`;

  return (
    <Screen title="Activity" heading="large" onBack={onBack}>
      <ScrollView contentContainerStyle={styles.content}>
        {noteSeen ? null : (
          <Banner
            variant="info"
            title={copy.history.note}
            actionLabel={copy.history.noteDismiss}
            onAction={() => {
              wallet.persona.set((data) => ({ ...data, historyNoteSeen: true }));
            }}
            message=""
          />
        )}
        {activity.originalConfirmedFirst ? (
          <AppText variant="footnote">{copy.history.originalConfirmed}</AppText>
        ) : null}
        <View
          style={styles.filters}
          accessibilityRole="radiogroup"
          accessibilityLabel="Activity filter"
        >
          {(['all', 'sent', 'received'] as const).map((key) => (
            <Chip
              key={key}
              label={copy.history.filters[key]}
              selected={filter === key}
              onPress={() => {
                setFilter(key);
              }}
              testID={`history-filter-${key}`}
            />
          ))}
        </View>
        <ActivityList
          activity={shown}
          nowMs={now}
          onOpen={setSelected}
          onRetry={() => {
            void activity.refresh();
          }}
        />
        {activity.hidden.length > 0 ? (
          <Row
            variant="navigation"
            title={
              showHidden
                ? copy.history.hiddenLabel
                : copy.history.showHidden(activity.hidden.length)
            }
            control="chevron"
            onPress={() => {
              setShowHidden((value) => !value);
            }}
            testID="hidden-entries"
          />
        ) : null}
      </ScrollView>

      <Sheet
        visible={selected !== null}
        title={
          selected === null
            ? ''
            : selected.local?.kind === 'revoke'
              ? copy.history.revokedTitle(selected.symbol)
              : `${selected.direction === 'sent' ? 'Sent' : 'Received'} ${selected.symbol}`
        }
        onDismiss={() => {
          setSelected(null);
        }}
        actions={
          selected?.status === 'pending' &&
          selected.local !== null &&
          activity.isReplaceable(selected.hash) ? (
            <>
              <Button
                label={copy.history.speedUpTitle}
                onPress={() => {
                  void startReplace(selected, 'speed-up');
                }}
                testID="speed-up"
              />
              <Button
                variant="secondary"
                label={copy.history.cancel}
                onPress={() => {
                  void startReplace(selected, 'cancel');
                }}
                testID="cancel-send"
              />
            </>
          ) : selected?.status === 'not-sent' ? (
            <AppText>{copy.history.notSent}</AppText>
          ) : undefined
        }
      >
        {selected === null ? null : (
          <View style={styles.detail}>
            {selected.local?.kind === 'revoke' ? null : (
              <AppText>{`${formatTokenDetail(selected.amount, selected.decimals)} ${selected.symbol}`}</AppText>
            )}
            <AppText color="secondary">{`${chainById(selected.chainId).name} \u00b7 ${formatAbsolute(selected.atMs)}`}</AppText>
            <AppText color="secondary" selectable>
              {selected.hash}
            </AppText>
            {selected.status === 'failed' && selected.feePaid !== null ? (
              <AppText>
                {copy.history.failedSub(
                  `${formatTokenDetail(selected.feePaid, 18)} ${nativeInfo(chainById(selected.chainId)).symbol}`,
                )}
              </AppText>
            ) : null}
          </View>
        )}
      </Sheet>

      <Sheet
        visible={replacing !== null}
        title={replacing?.kind === 'cancel' ? copy.history.cancelTitle : copy.history.speedUpTitle}
        onDismiss={() => {
          setReplacing(null);
        }}
        actions={
          <Button
            label={
              replacing?.kind === 'cancel'
                ? copy.history.cancelSend
                : copy.history.speedUp(
                    plan === null || replacing === null
                      ? ''
                      : costOf(
                          speed === 'fast' ? plan.fast : plan.fastest,
                          replacing.entry.chainId,
                        ),
                  )
            }
            state={
              busy
                ? 'loading'
                : plan === null || replacing === null || plan.blocked
                  ? 'disabled'
                  : 'default'
            }
            onPress={() => {
              void confirmReplace();
            }}
            testID="confirm-replace"
          />
        }
      >
        {replacing?.failed === true ? (
          <AppText>{copy.send.broadcastUnreachable}</AppText>
        ) : plan === null || replacing === null ? (
          <AppText color="secondary">{copy.common.loading}</AppText>
        ) : (
          <>
            {plan.blocked ? <AppText>{copy.history.feeTooHigh}</AppText> : null}
            <RadioCard
              title={copy.history.fast}
              value={copy.history.upTo(costOf(plan.fast, replacing.entry.chainId))}
              selected={speed === 'fast'}
              onSelect={() => {
                setSpeed('fast');
              }}
              testID="option-fast"
            />
            {replacing.kind === 'cancel' ? null : (
              <RadioCard
                title={copy.history.fastest}
                value={copy.history.upTo(costOf(plan.fastest, replacing.entry.chainId))}
                selected={speed === 'fastest'}
                onSelect={() => {
                  setSpeed('fastest');
                }}
                testID="option-fastest"
              />
            )}
          </>
        )}
        {message === null ? null : (
          <>
            <Announce message={message} />
            <AppText {...liveRegion('polite')}>{message}</AppText>
          </>
        )}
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
  detail: { gap: theme.space['2'] },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
});

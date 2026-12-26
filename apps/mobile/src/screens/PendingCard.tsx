import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { LinearTransition } from 'react-native-reanimated';

import { Announce } from '../components/Announce';
import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { HoldButton } from '../components/HoldButton';
import { Icon } from '../components/Icon';
import { MorphText } from '../components/MorphText';
import { TxIcon } from '../components/TxIcon';
import { chainById, nativeInfo } from '../chains/chains';
import { activityCopy } from '../copy/activity';
import { replaceCopy } from '../copy/replace';
import { isApproval, type HistoryEntry } from '../history/build';
import { extraCost, preparedFor, shortfall } from '../history/replacement';
import { counterpartyLabel } from '../history/rows';
import { useReplacement } from '../history/useReplacement';
import { fiatValueE18, formatFiat, formatTokenDetail, formatTokenList } from '../money/amount';
import { riseOut } from '../motion/rise';
import { priceFor } from '../prices/prices';
import type { ReplaceKind } from '../send/replace';
import { SecureScreen } from '../shell/SecureScreen';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import { useElapsedSeconds } from './useElapsedSeconds';
import type { WalletAccount } from '../wallet/services';

/** How long the finished words ("Sped up", "Cancelled") stay before the card folds and the list reads again. */
export const settleMs = 1400;

export interface PendingCardProps {
  entry: HistoryEntry;
  offline: boolean;
  account: WalletAccount;
  onOpen: (entry: HistoryEntry) => void;
  /** The replacement was signed and sent; the list should read the chain again. */
  onSent: () => void;
}

/**
 * A send still waiting on the chain. Speed up and Cancel work in place: the status line morphs to
 * the extra fee, a hold confirms it, and the buttons fold away once it is sent.
 */
export function PendingCard({ entry, offline, account, onOpen, onSent }: PendingCardProps) {
  const wallet = useWallet();
  const seconds = useElapsedSeconds(entry.atMs, wallet.nowMs);
  const prices = useStore(wallet.prices, (value) => value);
  const [kind, setKind] = useState<ReplaceKind | null>(null);
  const [done, setDone] = useState<ReplaceKind | null>(null);
  const replacement = useReplacement({
    entry: kind === null || done !== null ? null : entry,
    kind: kind ?? 'speed-up',
    account,
    offline,
    onSent: () => {
      setDone(kind);
    },
  });
  const { view, level, sending, problem } = replacement;

  useEffect(() => {
    if (done === null) return;
    const timer = setTimeout(onSent, settleMs);
    return () => {
      clearTimeout(timer);
    };
  }, [done, onSent]);

  const cancel = kind === 'cancel';
  const local = entry.local;
  const symbol = nativeInfo(chainById(entry.chainId)).symbol;
  const prepared = view.kind === 'ready' ? preparedFor(view.plan, cancel ? 'normal' : level) : null;
  const missing =
    view.kind === 'ready' && prepared !== null && local !== null && kind !== null
      ? shortfall(view.plan, prepared, local, kind)
      : null;
  const priced = prices === null ? undefined : priceFor(prices, entry.chainId, null);
  const money = (value: bigint) =>
    priced === undefined
      ? `${formatTokenDetail(value, 18)} ${symbol}`
      : formatFiat(fiatValueE18(value, 18, priced.usdE18));
  const extra = prepared !== null && local !== null ? extraCost(prepared, local) : null;
  const blocked = offline
    ? replaceCopy.needsConnection
    : view.kind === 'ready' && view.plan.blocked
      ? replaceCopy.feeTooHigh
      : missing !== null
        ? replaceCopy.missing(formatTokenDetail(missing, 18), symbol)
        : undefined;
  const ready = view.kind === 'ready' && blocked === undefined;

  const who = counterpartyLabel(entry);
  const title = isApproval(entry)
    ? activityCopy.revoking(who)
    : activityCopy.sendingTo(
        `${formatTokenList(entry.amount, entry.decimals)} ${entry.symbol}`,
        who,
      );

  const status =
    done !== null
      ? done === 'cancel'
        ? activityCopy.morph.cancelled
        : activityCopy.morph.spedUp
      : sending
        ? cancel
          ? activityCopy.morph.cancelling
          : activityCopy.morph.replacing
        : kind === null
          ? activityCopy.pendingFor(seconds)
          : view.kind === 'already'
            ? replaceCopy.doneTitle
            : view.kind === 'unavailable'
              ? replaceCopy.failed
              : view.kind === 'planning'
                ? offline
                  ? replaceCopy.needsConnection
                  : replaceCopy.preparing
                : extra === null
                  ? activityCopy.pendingFor(seconds)
                  : cancel
                    ? activityCopy.morph.cancelFee(money(extra))
                    : replaceCopy.extra(money(extra));
  // The words morph when the card changes state; a ticking count under the same state is drawn in place.
  const statusKey =
    done !== null
      ? `done-${done}`
      : sending
        ? 'sending'
        : kind === null
          ? 'idle'
          : `${kind}-${view.kind}-${extra === null ? 'wait' : 'fee'}`;
  const settled = done !== null;
  const disabled = offline && kind === null;

  return (
    <Animated.View
      layout={LinearTransition.springify()}
      style={styles.card}
      testID={`pending-card-${entry.id}`}
    >
      {kind === null ? null : <SecureScreen />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${status}`}
        onPress={() => {
          onOpen(entry);
        }}
        style={styles.cardHead}
        testID={`activity-${entry.id}`}
      >
        <TxIcon direction="sent" status={settled ? 'confirmed' : 'pending'} />
        <View style={styles.cardText}>
          <AppText variant="body" weight="600" numberOfLines={1}>
            {title}
          </AppText>
          <MorphText
            variant="detail"
            align="start"
            morphKey={statusKey}
            numberOfLines={1}
            style={settled ? styles.doneLine : styles.pendingLine}
            testID={`pending-status-${entry.id}`}
          >
            {status}
          </MorphText>
        </View>
      </Pressable>
      {settled ? null : (
        <Animated.View exiting={riseOut} style={styles.actions}>
          {kind === null ? (
            <View style={styles.buttons}>
              <Button
                variant="secondary"
                size="md"
                width="fill"
                state={disabled ? 'disabled' : 'default'}
                icon={
                  <Icon
                    name="flash"
                    size={theme.size['icon-sm']}
                    color={theme.color.text.primary}
                  />
                }
                label={activityCopy.speedUp}
                onPress={() => {
                  setKind('speed-up');
                }}
                testID={`speed-up-${entry.id}`}
              />
              <Button
                variant="cancel"
                size="md"
                width="fill"
                state={disabled ? 'disabled' : 'default'}
                label={activityCopy.cancel}
                onPress={() => {
                  setKind('cancel');
                }}
                testID={`cancel-${entry.id}`}
              />
            </View>
          ) : view.kind === 'already' ? (
            <Button
              variant="secondary"
              size="md"
              label={replaceCopy.close}
              onPress={() => {
                setKind(null);
              }}
              testID={`replace-close-${entry.id}`}
            />
          ) : (
            <View style={styles.buttons}>
              {sending ? null : (
                <Button
                  variant="ghost"
                  size="md"
                  label={activityCopy.back}
                  onPress={() => {
                    setKind(null);
                  }}
                  testID={`replace-back-${entry.id}`}
                />
              )}
              <View style={styles.hold}>
                <HoldButton
                  size="md"
                  verb={cancel ? replaceCopy.cancelVerb : activityCopy.morph.speedUpVerb}
                  confirmedLabel={cancel ? replaceCopy.cancelling : activityCopy.morph.replacing}
                  variant={cancel ? 'destructive' : 'primary'}
                  state={sending ? 'loading' : ready ? 'default' : 'disabled'}
                  onConfirm={replacement.submit}
                  testID={`replace-hold-${entry.id}`}
                />
              </View>
            </View>
          )}
          {blocked !== undefined && kind !== null && view.kind === 'ready' ? (
            <AppText variant="footnote" color="secondary" testID={`replace-blocked-${entry.id}`}>
              {blocked}
            </AppText>
          ) : null}
          {disabled ? (
            <AppText variant="footnote" color="secondary" testID={`needs-connection-${entry.id}`}>
              {activityCopy.needsConnection}
            </AppText>
          ) : null}
          {problem === null ? null : (
            <>
              <Announce message={problem} />
              <AppText variant="footnote" testID={`replace-problem-${entry.id}`}>
                {problem}
              </AppText>
            </>
          )}
        </Animated.View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    gap: theme.space['3'],
    marginTop: theme.space['2.5'],
    padding: theme.space['3.5'],
  },
  cardHead: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  cardText: { flex: 1, gap: theme.space['1'], minWidth: 0 },
  pendingLine: { color: theme.color.status.warning, fontVariant: ['tabular-nums'] },
  doneLine: { color: theme.color.status.safe, fontVariant: ['tabular-nums'] },
  actions: { gap: theme.space['2'] },
  buttons: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  hold: { flex: 1 },
});

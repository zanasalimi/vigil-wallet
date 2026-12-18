import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '../components/AppText';
import { Button } from '../components/Button';
import { HoldButton } from '../components/HoldButton';
import { ProgressLine } from '../components/ProgressLine';
import { RadioCard } from '../components/RadioCard';
import { Row } from '../components/Row';
import { Sheet } from '../components/Sheet';
import { useSlowOp } from '../components/useSlowOp';
import { Announce } from '../components/Announce';
import { liveRegion } from '../components/a11y';
import { chainById, nativeInfo } from '../chains/chains';
import { replaceCopy } from '../copy/replace';
import { fiatValueE18, formatFeeCeiling, formatFiat, formatTokenDetail } from '../money/amount';
import { priceFor } from '../prices/prices';
import type { ReplaceKind } from '../send/replace';
import { useStore } from '../store/store';
import { theme } from '../theme';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import type { HistoryEntry } from './build';
import { extraCost, feeLevels, preparedFor, shortfall, type FeeLevel } from './replacement';
import { useReplacement } from './useReplacement';

export interface SpeedUpSheetProps {
  /** The pending transfer to replace; null keeps the sheet closed. */
  entry: HistoryEntry | null;
  kind: ReplaceKind;
  account: WalletAccount;
  offline: boolean;
  onClose: () => void;
  /** The replacement was signed and sent; the list should read the chain again. */
  onSent: () => void;
}

/** Speed up and Cancel in one sheet: a plain choice first, the fee detail one tap away. */
export function SpeedUpSheet({
  entry,
  kind,
  account,
  offline,
  onClose,
  onSent,
}: SpeedUpSheetProps) {
  const wallet = useWallet();
  const prices = useStore(wallet.prices, (value) => value);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const replacement = useReplacement({
    entry,
    kind,
    account,
    offline,
    onSent: () => {
      onSent();
      onClose();
    },
  });
  const { view, level, sending, problem } = replacement;
  const phase = useSlowOp({ running: sending, attempt });
  const cancel = kind === 'cancel';
  const local = entry?.local ?? null;
  const symbol = entry === null ? '' : nativeInfo(chainById(entry.chainId)).symbol;

  const prepared = view.kind === 'ready' ? preparedFor(view.plan, cancel ? 'normal' : level) : null;
  const missing =
    view.kind === 'ready' && prepared !== null && local !== null
      ? shortfall(view.plan, prepared, local, kind)
      : null;
  const priced =
    entry === null || prices === null ? undefined : priceFor(prices, entry.chainId, null);
  const money = (value: bigint) =>
    priced === undefined
      ? `${formatTokenDetail(value, 18)} ${symbol}`
      : formatFiat(fiatValueE18(value, 18, priced.usdE18));
  const extra = prepared !== null && local !== null ? extraCost(prepared, local) : null;

  const blockedReason = offline
    ? replaceCopy.needsConnection
    : view.kind === 'ready' && view.plan.blocked
      ? replaceCopy.feeTooHigh
      : missing !== null
        ? replaceCopy.missing(formatTokenDetail(missing, 18), symbol)
        : undefined;
  const ready = view.kind === 'ready' && blockedReason === undefined;
  const buttonState = sending ? 'loading' : ready ? 'default' : 'disabled';

  function close() {
    setDetailsOpen(false);
    onClose();
  }

  const actions =
    view.kind === 'already' ? (
      <Button label={replaceCopy.close} onPress={close} testID="replace-close" />
    ) : cancel ? (
      <HoldButton
        verb={replaceCopy.cancelVerb}
        confirmedLabel={replaceCopy.cancelling}
        variant="destructive"
        state={sending ? 'loading' : ready ? 'default' : 'disabled'}
        onConfirm={replacement.submit}
        testID="replace-hold"
      />
    ) : (
      <Button
        label={replaceCopy.speedUp}
        state={buttonState}
        {...(blockedReason === undefined ? {} : { reason: blockedReason })}
        onPress={replacement.submit}
        testID="replace-confirm"
      />
    );

  return (
    <Sheet
      visible={entry !== null}
      title={
        view.kind === 'already'
          ? replaceCopy.doneTitle
          : cancel
            ? replaceCopy.cancelTitle
            : replaceCopy.speedUpTitle
      }
      onDismiss={close}
      mustDecide={sending}
      actions={actions}
    >
      <View style={styles.body}>
        <AppText color="secondary">
          {view.kind === 'already'
            ? replaceCopy.doneBody
            : cancel
              ? replaceCopy.cancelBody
              : replaceCopy.speedUpBody}
        </AppText>
        {view.kind === 'planning' ? (
          <AppText color="secondary" testID="replace-preparing">
            {offline ? replaceCopy.needsConnection : replaceCopy.preparing}
          </AppText>
        ) : null}
        {view.kind === 'unavailable' ? (
          <AppText testID="replace-failed">{replaceCopy.failed}</AppText>
        ) : null}
        {view.kind === 'ready' && !cancel && extra !== null ? (
          <AppText variant="headline" testID="replace-extra">
            {replaceCopy.extra(money(extra))}
          </AppText>
        ) : null}
        {view.kind === 'ready' && local !== null ? (
          <>
            <Row
              variant="navigation"
              title={replaceCopy.details}
              control="chevron"
              expanded={detailsOpen}
              onPress={() => {
                setDetailsOpen((open) => !open);
              }}
              testID="replace-details"
            />
            {detailsOpen ? (
              <View style={styles.details}>
                {cancel
                  ? null
                  : feeLevels.map((option: FeeLevel) => (
                      <RadioCard
                        key={option}
                        title={replaceCopy.levels[option]}
                        value={replaceCopy.upTo(
                          `${formatFeeCeiling(preparedFor(view.plan, option).maxTotalFee, 18)} ${symbol}`,
                        )}
                        selected={level === option}
                        onSelect={() => {
                          replacement.setLevel(option);
                        }}
                        testID={`replace-level-${option}`}
                      />
                    ))}
                <AppText variant="footnote" color="secondary">
                  {replaceCopy.nonce(local.nonce)}
                </AppText>
              </View>
            ) : null}
          </>
        ) : null}
        <ProgressLine
          phase={phase}
          words={replaceCopy.sending}
          stuckWords={replaceCopy.checkActivity}
          actions={[
            {
              label: replaceCopy.keepWaiting,
              onPress: () => {
                setAttempt((value) => value + 1);
              },
            },
          ]}
        />
        {problem === null ? null : (
          <>
            <Announce message={problem} />
            <AppText {...liveRegion('polite')} testID="replace-problem">
              {problem}
            </AppText>
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: theme.space['3'] },
  details: { gap: theme.space['2'] },
});

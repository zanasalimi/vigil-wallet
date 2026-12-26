import { StyleSheet, View } from 'react-native';

import { Announce } from '../../components/Announce';
import { liveRegion } from '../../components/a11y';
import { AmountPad, type AmountPreset } from '../../components/AmountPad';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { AssetPill } from '../../components/AssetPill';
import { Button } from '../../components/Button';
import { Disclosure } from '../../components/Disclosure';
import { Icon } from '../../components/Icon';
import { ProgressLine } from '../../components/ProgressLine';
import { Skeleton } from '../../components/Skeleton';
import { useSlowOp } from '../../components/useSlowOp';
import { assetSheetCopy } from '../../copy/assetSheet';
import { sendCopy } from '../../copy/send';
import type { HomeRow } from '../../home/model';
import { fiatValueE18, formatBalance, formatFiat, formatTokenDetail } from '../../money/amount';
import {
  maxSendable,
  presetAmountText,
  validateAmount,
  type AmountState,
  type PresetPercent,
} from '../../send/amount';
import { networkFee } from '../../send/feeText';
import type { FeeEstimate } from '../../send/useFeeEstimate';
import { theme } from '../../theme';

export type ReviewProblem = string | null;

export interface AmountStepProps {
  asset: HomeRow;
  /** Opens the asset and network drawer. */
  onChooseAsset: () => void;
  /** The drawer is showing. */
  choosing: boolean;
  /**
   * The recipient has been checked for this asset on this network. Until it has, nothing can be
   * reviewed: an answer for the asset that was picked before says nothing about this one.
   */
  recipientChecked: boolean;
  nativeBalance: bigint;
  text: string;
  onChangeText: (text: string) => void;
  fee: FeeEstimate;
  onRetryFee: () => void;
  chainName: string;
  nativeSymbol: string;
  /** The wallet that pays, named in the fee shortage line. */
  walletName: string;
  /** Dollar prices scaled by 1e18, or null when there is none (always null on a test network). */
  priceUsdE18: bigint | null;
  nativePriceUsdE18: bigint | null;
  testnet: boolean;
  offline: boolean;
  reviewing: boolean;
  /** The last review or send failure, in plain language. */
  problem: ReviewProblem;
  /** The first-time line about who gets the fee has been dismissed in this persona. */
  feeNoteSeen: boolean;
  onFeeNoteSeen: () => void;
  onReview: (value: bigint) => void;
}

export function amountMessage(
  state: AmountState,
  asset: HomeRow,
  nativeSymbol: string,
  walletName: string,
  max: bigint,
): string | null {
  switch (state.kind) {
    case 'invalid':
      return sendCopy.amount.invalid;
    case 'too-many-decimals':
      return sendCopy.amount.tooManyDecimals(asset.symbol, state.places);
    case 'over-balance':
      return sendCopy.amount.overBalance(
        `${formatBalance(max, asset.decimals, asset.symbol)} ${asset.symbol}`,
      );
    case 'fee-shortfall':
      return sendCopy.amount.cannotCoverFee(
        walletName,
        formatTokenDetail(state.missing, 18),
        nativeSymbol,
      );
    case 'empty':
    case 'zero':
    case 'ok':
      return null;
  }
}

const presetPercent: Readonly<Record<AmountPreset, PresetPercent>> = {
  quarter: 25n,
  half: 50n,
  max: 100n,
};

export function AmountStep({
  asset,
  onChooseAsset,
  choosing,
  recipientChecked,
  nativeBalance,
  text,
  onChangeText,
  fee,
  onRetryFee,
  chainName,
  nativeSymbol,
  walletName,
  priceUsdE18,
  nativePriceUsdE18,
  testnet,
  offline,
  reviewing,
  problem,
  feeNoteSeen,
  onFeeNoteSeen,
  onReview,
}: AmountStepProps) {
  const feeReady = fee.kind === 'ready';
  const maxFee = fee.kind === 'ready' ? fee.maxFee : 0n;
  const isNative = asset.token === null;
  const state = validateAmount({
    text,
    decimals: asset.decimals,
    balance: asset.balance,
    nativeBalance,
    maxFee,
    isNative,
  });
  const max = maxSendable({ isNative, balance: asset.balance, maxFee });
  const ceiling = max.kind === 'ok' ? max.value : 0n;
  // A native balance that cannot pay the fee has nothing to send, whatever is typed.
  const noFeeCover = isNative && feeReady && max.kind === 'no-fee-cover' && asset.balance > 0n;
  const message =
    amountMessage(state, asset, nativeSymbol, walletName, ceiling) ??
    (noFeeCover ? sendCopy.amount.balanceBelowFee(nativeSymbol) : null);
  const over = state.kind === 'over-balance' || state.kind === 'fee-shortfall';
  const estimating = fee.kind === 'loading';
  const phase = useSlowOp({ running: estimating });
  const canReview = state.kind === 'ok' && feeReady && recipientChecked && !offline && !reviewing;

  // A dimmed button must say why, or a screen reader user cannot tell what is missing.
  const reason = canReview || reviewing ? undefined : reviewBlocker();
  // The error row above already says it, and the fee line says what it is waiting for.
  function reviewBlocker(): string | undefined {
    if (offline) return sendCopy.amount.offline;
    if (fee.kind === 'down' || estimating || message !== null) return undefined;
    if (!recipientChecked) return sendCopy.amount.checkingRecipient;
    return sendCopy.amount.needsAmount;
  }

  const typed = state.kind === 'ok' ? state.value : null;
  const alt =
    typed === null || priceUsdE18 === null
      ? null
      : `about ${formatFiat(fiatValueE18(typed, asset.decimals, priceUsdE18))}`;
  const feeText = feeReady
    ? networkFee({
        maxFee: fee.maxFee,
        symbol: nativeSymbol,
        priceUsdE18: nativePriceUsdE18,
        testnet,
      })
    : null;

  function preset(kind: AmountPreset) {
    const next = presetAmountText({
      percent: presetPercent[kind],
      balance: asset.balance,
      decimals: asset.decimals,
      symbol: asset.symbol,
      isNative,
      maxFee,
    });
    if (next !== null) onChangeText(next);
  }

  return (
    <View style={styles.step}>
      <AssetPill
        testID="send-asset"
        symbol={asset.symbol}
        chainId={asset.chainId}
        address={asset.token}
        network={chainName}
        label={assetSheetCopy.choose(asset.symbol, chainName)}
        expanded={choosing}
        onPress={onChooseAsset}
      />

      <AmountPad
        value={text}
        onChange={onChangeText}
        decimals={asset.decimals}
        symbol={asset.symbol}
        over={over}
        alt={alt}
        available={`${formatBalance(asset.balance, asset.decimals, asset.symbol)} ${asset.symbol}`}
        onPreset={preset}
        // A share of a native balance depends on the fee, so it waits for the estimate.
        presetsDisabled={isNative && (!feeReady || noFeeCover)}
        disabled={reviewing}
      />

      {message === null ? (
        // Holds the line's place so Review does not drop when an error appears.
        <View style={styles.errorSlot} />
      ) : (
        <View
          style={styles.error}
          {...liveRegion('assertive')}
          accessibilityRole="alert"
          testID="send-amount-error"
        >
          <Announce message={message} />
          <Icon name="alert" size={theme.size['icon-sm']} color={theme.color.status.danger} />
          <AppText variant="callout" style={styles.errorText}>
            {message}
          </AppText>
        </View>
      )}

      {estimating ? (
        <View testID="send-fee-skeleton" style={styles.feeBlock}>
          <Skeleton text="callout" ratio={0.6} />
          <ProgressLine
            phase={phase}
            words={sendCopy.amount.explain}
            stuckWords={sendCopy.amount.estimating}
            actions={[{ label: sendCopy.amount.tryAgain, onPress: onRetryFee }]}
            testID="send-fee-progress"
          />
        </View>
      ) : null}
      {feeText === null ? null : (
        <View testID="send-fee-row" style={styles.feeBlock}>
          <View style={styles.detailRow}>
            <AppText variant="callout" color="secondary">
              {sendCopy.amount.feeLabel}
            </AppText>
            <AppText
              variant="callout"
              weight="600"
              style={styles.detailValue}
              testID="send-fee-value"
            >
              {feeText.headline}
            </AppText>
          </View>
          <Disclosure label={sendCopy.amount.feeDetails}>
            <AppText variant="footnote" color="secondary" style={styles.centred}>
              {sendCopy.amount.feeExact(feeText.exact)}
            </AppText>
          </Disclosure>
        </View>
      )}
      {fee.kind === 'down' ? (
        <Banner
          variant="warning"
          title={sendCopy.amount.unavailable}
          message={sendCopy.amount.unavailableWhy}
          actionLabel={sendCopy.amount.tryAgain}
          onAction={onRetryFee}
          testID="network-down"
        />
      ) : null}
      {feeNoteSeen ? null : (
        <AppText variant="footnote" color="secondary" style={styles.centred} testID="send-fee-note">
          {sendCopy.amount.feeFirst}
        </AppText>
      )}
      {offline ? (
        <Banner
          variant="warning"
          title={sendCopy.amount.offline}
          message={sendCopy.amount.needsAmount}
          testID="offline-note"
        />
      ) : null}
      {problem === null ? null : (
        <>
          <Announce message={problem} />
          <AppText
            variant="callout"
            {...liveRegion('polite')}
            style={styles.centred}
            testID="send-problem"
          >
            {problem}
          </AppText>
        </>
      )}

      <Button
        label={reviewing ? sendCopy.amount.checking : sendCopy.review}
        state={reviewing ? 'loading' : canReview ? 'default' : 'disabled'}
        {...(reason === undefined ? {} : { reason })}
        onPress={() => {
          if (state.kind !== 'ok') return;
          // The line about who gets the fee has done its job once the person goes on.
          if (!feeNoteSeen) onFeeNoteSeen();
          onReview(state.value);
        }}
        testID="send-review"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  step: { gap: theme.space['3'] },
  error: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    justifyContent: 'center',
    minHeight: theme.typography.callout.lineHeight,
  },
  errorText: { flexShrink: 1, textAlign: 'center' },
  errorSlot: { minHeight: theme.typography.callout.lineHeight },
  centred: { textAlign: 'center' },
  feeBlock: { alignItems: 'center', gap: theme.space['1'] },
  detailRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['2'],
    justifyContent: 'center',
  },
  detailValue: { flexShrink: 1, fontVariant: ['tabular-nums'] },
});

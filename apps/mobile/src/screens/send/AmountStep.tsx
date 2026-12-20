import { StyleSheet, View } from 'react-native';

import { Announce } from '../../components/Announce';
import { liveRegion } from '../../components/a11y';
import { AmountPad, type AmountPreset } from '../../components/AmountPad';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { Disclosure } from '../../components/Disclosure';
import { Icon } from '../../components/Icon';
import { ProgressLine } from '../../components/ProgressLine';
import { Skeleton } from '../../components/Skeleton';
import { TokenAvatar } from '../../components/TokenAvatar';
import { useSlowOp } from '../../components/useSlowOp';
import { componentCopy } from '../../copy/components';
import { sendCopy } from '../../copy/send';
import type { HomeRow } from '../../home/model';
import { fiatValueE18, formatBalance, formatFiat, formatTokenDetail } from '../../money/amount';
import { maxSendable, validateAmount, type AmountState } from '../../send/amount';
import { networkFee } from '../../send/feeText';
import type { FeeEstimate } from '../../send/useFeeEstimate';
import { theme } from '../../theme';
import { avatarLogos } from '../../tokens/logos';

export type ReviewProblem = string | null;

export interface AmountStepProps {
  assets: readonly HomeRow[];
  asset: HomeRow;
  onAsset: (row: HomeRow) => void;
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
        `${formatBalance(asset.balance, asset.decimals, asset.symbol)} ${asset.symbol}`,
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

const presetPercent: Readonly<Record<Exclude<AmountPreset, 'max'>, bigint>> = {
  quarter: 25n,
  half: 50n,
};

export function AmountStep({
  assets,
  asset,
  onAsset,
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
  const message = amountMessage(state, asset, nativeSymbol, walletName, ceiling);
  const over = state.kind === 'over-balance' || state.kind === 'fee-shortfall';
  const feeReady = fee.kind === 'ready';
  const estimating = fee.kind === 'loading';
  const phase = useSlowOp({ running: estimating });
  const canReview = state.kind === 'ok' && feeReady && !offline && !reviewing;

  // A dimmed button must say why, or a screen reader user cannot tell what is missing.
  const reason = canReview || reviewing ? undefined : reviewBlocker();
  // The error row above already says it, and the fee line says what it is waiting for.
  function reviewBlocker(): string | undefined {
    if (offline) return sendCopy.amount.offline;
    if (fee.kind === 'down' || estimating || message !== null) return undefined;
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
    const base = max.kind === 'ok' ? max.value : asset.balance;
    const value = kind === 'max' ? base : (base * presetPercent[kind]) / 100n;
    onChangeText(formatTokenDetail(value, asset.decimals).replace(/,/gu, ''));
  }

  return (
    <View style={styles.step}>
      <View style={styles.asset} testID="send-asset">
        <TokenAvatar
          size="sm"
          symbol={asset.symbol}
          {...avatarLogos(asset.chainId, asset.token, asset.symbol)}
        />
        <AppText variant="callout" weight="600">
          {sendCopy.amount.asset(asset.symbol, chainName)}
        </AppText>
        <AppText variant="footnote" color="tertiary">
          {`· ${formatBalance(asset.balance, asset.decimals, asset.symbol)}`}
        </AppText>
      </View>
      {assets.length > 1 ? (
        <View
          style={styles.chips}
          accessibilityRole="radiogroup"
          accessibilityLabel={sendCopy.amount.assets}
        >
          {assets.map((row) => (
            <Chip
              key={row.key}
              label={row.symbol}
              selected={row.key === asset.key}
              onPress={() => {
                onAsset(row);
              }}
            />
          ))}
        </View>
      ) : null}

      <AmountPad
        value={text}
        onChange={onChangeText}
        decimals={asset.decimals}
        symbol={asset.symbol}
        over={over}
        alt={alt}
        available={`${formatBalance(asset.balance, asset.decimals, asset.symbol)} ${asset.symbol}`}
        onPreset={preset}
        disabled={reviewing}
      />

      {message === null ? null : (
        <View style={styles.error} {...liveRegion('polite')} testID="send-amount-error">
          <Announce message={message} />
          <Icon name="alert" size={theme.size['icon-sm']} color={theme.color.status.danger} />
          <AppText variant="callout" style={styles.errorText}>
            {message}
          </AppText>
        </View>
      )}

      {estimating ? (
        <View testID="send-fee-skeleton">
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
            <AppText variant="callout" color="tertiary">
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
            <AppText variant="footnote" color="secondary">
              {sendCopy.amount.feeExact(feeText.exact)}
            </AppText>
          </Disclosure>
        </View>
      )}
      {fee.kind === 'down' ? (
        <Banner
          variant="warning"
          title={sendCopy.amount.unavailable}
          message={sendCopy.amount.estimating}
          actionLabel={sendCopy.amount.tryAgain}
          onAction={onRetryFee}
          testID="network-down"
        />
      ) : null}
      {feeNoteSeen ? null : (
        <View style={styles.note} testID="send-fee-note">
          <AppText variant="footnote" color="secondary" style={styles.errorText}>
            {sendCopy.amount.feeFirst}
          </AppText>
          <Button
            variant="ghost"
            size="sm"
            width="auto"
            label={componentCopy.gotIt}
            onPress={onFeeNoteSeen}
          />
        </View>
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
          <AppText variant="callout" {...liveRegion('polite')} testID="send-problem">
            {problem}
          </AppText>
        </>
      )}

      <Button
        label={sendCopy.review}
        state={reviewing ? 'loading' : canReview ? 'default' : 'disabled'}
        {...(reason === undefined ? {} : { reason })}
        onPress={() => {
          if (state.kind === 'ok') onReview(state.value);
        }}
        testID="send-review"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  step: { gap: theme.space['3'] },
  asset: {
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    height: theme.size['touch-min-ios'],
    // The kit sits the pad's number 10 points under the pill; the step's own gap is 12.
    marginBottom: -theme.space['1.5'],
    paddingLeft: theme.space['1.5'],
    paddingRight: theme.space['3'],
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: theme.space['2'],
    justifyContent: 'center',
  },
  error: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
  errorText: { flex: 1 },
  feeBlock: { gap: theme.space['2'] },
  detailRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: theme.space['4'],
    justifyContent: 'space-between',
    minHeight: theme.size['touch-min-ios'],
  },
  detailValue: { flexShrink: 1, fontVariant: ['tabular-nums'], textAlign: 'right' },
  note: { alignItems: 'center', flexDirection: 'row', gap: theme.space['2'] },
});

import { StyleSheet, View } from 'react-native';

import { Announce } from '../../components/Announce';
import { liveRegion } from '../../components/a11y';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { Chip } from '../../components/Chip';
import { TextField } from '../../components/TextField';
import { copy } from '../../copy/copy';
import type { HomeRow } from '../../home/model';
import { formatTokenDetail } from '../../money/amount';
import { maxSendable, validateAmount } from '../../send/amount';
import type { FeeEstimate } from '../../send/useFeeEstimate';
import { theme } from '../../theme';

export type ReviewProblem = string | null;

export interface AmountStepProps {
  assets: readonly HomeRow[];
  asset: HomeRow;
  onAsset: (row: HomeRow) => void;
  nativeBalance: bigint;
  text: string;
  onChangeText: (text: string) => void;
  fee: FeeEstimate;
  chainName: string;
  nativeSymbol: string;
  offline: boolean;
  reviewing: boolean;
  /** The last review or send failure, in plain language. */
  problem: ReviewProblem;
  onReview: (value: bigint) => void;
}

export function amountMessage(
  state: ReturnType<typeof validateAmount>,
  asset: HomeRow,
  chainName: string,
  nativeSymbol: string,
): string | null {
  switch (state.kind) {
    case 'invalid':
      return copy.send.invalidAmount;
    case 'too-many-decimals':
      return copy.send.tooManyDecimals(asset.symbol, state.places);
    case 'over-balance':
      return copy.send.overBalance(
        `${formatTokenDetail(asset.balance, asset.decimals)} ${asset.symbol}`,
      );
    case 'fee-shortfall':
      return copy.send.missingForFee(
        `${formatTokenDetail(state.missing, 18)} ${nativeSymbol}`,
        chainName,
      );
    case 'empty':
    case 'zero':
    case 'ok':
      return null;
  }
}

export function AmountStep({
  assets,
  asset,
  onAsset,
  nativeBalance,
  text,
  onChangeText,
  fee,
  chainName,
  nativeSymbol,
  offline,
  reviewing,
  problem,
  onReview,
}: AmountStepProps) {
  const maxFee = fee.kind === 'ready' ? fee.maxFee : 0n;
  const state = validateAmount({
    text,
    decimals: asset.decimals,
    balance: asset.balance,
    nativeBalance,
    maxFee,
    isNative: asset.token === null,
  });
  const message = amountMessage(state, asset, chainName, nativeSymbol);
  const feeReady = fee.kind === 'ready';
  const down = fee.kind === 'down';
  const canReview = state.kind === 'ok' && feeReady && !offline && !reviewing;
  const reviewHint = canReview || reviewing ? undefined : reviewBlocker();
  const max = maxSendable({ isNative: asset.token === null, balance: asset.balance, maxFee });

  // A dimmed button must say why, or a screen reader user cannot tell what is missing.
  function reviewBlocker(): string {
    if (offline) return copy.send.offline;
    if (down) return copy.send.networkDown;
    if (state.kind === 'empty' || state.kind === 'zero') return copy.send.reviewNeedsAmount;
    if (message !== null) return message;
    return copy.send.reviewNeedsFee;
  }

  return (
    <View style={styles.step}>
      <View style={styles.asset} testID="send-asset">
        <AppText variant="callout" weight="600">
          {copy.send.assetOn(asset.symbol, chainName)}
        </AppText>
      </View>
      {assets.length > 1 ? (
        <View
          style={styles.chips}
          accessibilityRole="radiogroup"
          accessibilityLabel={copy.common.asset}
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

      <TextField
        label={copy.send.amount}
        value={text}
        onChangeText={onChangeText}
        keyboardType="decimal-pad"
        placeholder="0"
        {...(message === null ? {} : { error: message })}
        trailing={
          <Button
            variant="ghost"
            size="sm"
            label={copy.send.max}
            testID="send-max"
            state={max.kind === 'ok' && feeReady ? 'default' : 'disabled'}
            onPress={() => {
              if (max.kind === 'ok')
                onChangeText(formatTokenDetail(max.value, asset.decimals).replace(/,/gu, ''));
            }}
          />
        }
        testID="send-amount-input"
      />

      <AppText variant="footnote" color="secondary">
        {copy.send.balance(`${formatTokenDetail(asset.balance, asset.decimals)} ${asset.symbol}`)}
      </AppText>
      {fee.kind === 'ready' ? (
        <AppText variant="footnote" color="secondary" testID="send-fee-row">
          {copy.send.fee(`${formatTokenDetail(fee.maxFee, 18)} ${nativeSymbol}`, null)}
        </AppText>
      ) : null}
      {max.kind === 'no-fee-cover' && asset.token === null ? (
        <AppText variant="footnote" color="secondary">
          {copy.send.feeNotCovered}
        </AppText>
      ) : null}
      {down ? (
        <Banner
          variant="warning"
          title={copy.send.networkDownTitle}
          message={copy.send.networkDown}
          testID="network-down"
        />
      ) : null}
      {offline ? (
        <Banner
          variant="warning"
          title={copy.common.offline}
          message={copy.send.offline}
          testID="offline-note"
        />
      ) : null}
      {problem === null ? null : (
        <>
          <Announce message={problem} />
          <AppText variant="footnote" {...liveRegion('polite')} testID="send-problem">
            {problem}
          </AppText>
        </>
      )}

      <Button
        label={copy.send.review}
        state={reviewing ? 'loading' : canReview ? 'default' : 'disabled'}
        {...(reviewHint === undefined ? {} : { hint: reviewHint })}
        onPress={() => {
          if (state.kind === 'ok') onReview(state.value);
        }}
        testID="send-review"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  step: { gap: theme.space['4'] },
  asset: {
    alignSelf: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.full,
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['2'],
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.space['2'] },
});

import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { isAddress } from 'viem';

import { AmountPad } from '../../components/AmountPad';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import type { SlowOpPhase } from '../../components/slowOp';
import { TokenAvatar } from '../../components/TokenAvatar';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { formatBalance, formatTokenDetail, parseUnits } from '../../money/amount';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { coinLogo, networkLogoOf } from '../../tokens/logos';
import type { WithdrawQuote } from '../service';
import type { FailReason } from '../types';
import { EarlyReleaseFlow, type EarlyReleaseFlowProps } from './EarlyReleaseFlow';
import { WithdrawDone } from './WithdrawDone';
import { WithdrawReview } from './WithdrawReview';

const text = vaultFlowCopy.withdraw;

export type QuoteStatus =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ready'; quote: WithdrawQuote }
  | { status: 'error'; reason: FailReason };

export type StartStatus =
  | { status: 'idle' }
  | { status: 'working' }
  | { status: 'error'; reason: FailReason }
  | { status: 'done'; hours: number; readyAt: number; value: bigint };

/** What releasing early needs from the route: the camera, the clipboard and which vault this is. */
export type ReleaseNowWiring = Pick<
  EarlyReleaseFlowProps,
  | 'vaultId'
  | 'permission'
  | 'onRequestPermission'
  | 'renderCamera'
  | 'readText'
  | 'onCopy'
  | 'onLockBack'
>;

export interface WithdrawViewProps {
  vaultName: string;
  guardianName: string | null;
  /** What the vault holds, wei. Null before the first read. */
  held: bigint | null;
  symbol: string;
  decimals: number;
  /** Wei this wallet holds to pay the fee, null while unknown. */
  feeBalance: bigint | null;
  offline: boolean;
  /** This wallet's own address. Money leaves the vault only to it, so there is nothing to type. */
  ownAddress: string;
  /** What this wallet is called, shown as where the money goes. */
  ownName: string;
  nowMs: () => number;
  chainId: number;
  quote: QuoteStatus;
  start: StartStatus;
  phase: SlowOpPhase;
  onQuote: (value: bigint, to: string) => void;
  onStart: (value: bigint, to: string) => void;
  onReceive: () => void;
  onKeepWaiting: () => void;
  onCheckLater: () => void;
  onDone: () => void;
  onBack: () => void;
  /** Absent where there is no camera to read the guardian's answer; the button is then not offered. */
  releaseNow?: ReleaseNowWiring;
}

/** Amount, then a review that spells out the wait before anything starts. */
export function WithdrawView(props: WithdrawViewProps) {
  const { symbol, decimals } = props;
  const [amountText, setAmountText] = useState('');
  const to = props.ownAddress;
  const [reviewing, setReviewing] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const logo = coinLogo(symbol);
  const networkLogo = networkLogoOf(props.chainId);
  const avatarLogo = {
    ...(logo === undefined ? {} : { logo }),
    ...(networkLogo === undefined ? {} : { networkLogo }),
  };

  const parsed = parseUnits(amountText, decimals);
  const value = parsed.ok ? parsed.value : null;
  const over = value !== null && props.held !== null && value > props.held;
  const formReady =
    value !== null &&
    value > 0n &&
    !over &&
    isAddress(to) &&
    !props.offline &&
    props.guardianName !== null;

  if (props.start.status === 'done') {
    return (
      <WithdrawDone
        value={props.start.value}
        symbol={symbol}
        decimals={decimals}
        ownName={props.ownName}
        guardianName={props.guardianName ?? props.vaultName}
        hours={props.start.hours}
        readyAt={props.start.readyAt}
        nowMs={props.nowMs}
        onDone={props.onDone}
      />
    );
  }

  const quote = props.quote.status === 'ready' ? props.quote.quote : null;
  if (releasing && value !== null && quote !== null && props.releaseNow !== undefined) {
    return (
      <EarlyReleaseFlow
        {...props.releaseNow}
        value={value}
        to={to}
        guardianName={props.guardianName ?? props.vaultName}
        walletName={props.ownName}
        symbol={symbol}
        decimals={decimals}
        hours={quote.hours}
        nowMs={props.nowMs}
        onDone={props.onDone}
        onBack={() => {
          setReleasing(false);
        }}
      />
    );
  }

  if (reviewing && value !== null) {
    return (
      <WithdrawReview
        {...props}
        value={value}
        to={to}
        onLeave={() => {
          setReviewing(false);
        }}
        onReleaseNow={
          props.releaseNow === undefined
            ? null
            : () => {
                setReleasing(true);
              }
        }
      />
    );
  }

  return (
    <Screen padded title={text.title} onBack={props.onBack}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        testID="withdraw-form"
      >
        {props.offline ? (
          <Banner variant="info" title={vaultFlowCopy.pair.offlineTitle} message={text.offline} />
        ) : null}
        {props.guardianName === null ? (
          <Banner
            variant="warning"
            title={text.noGuardianTitle}
            message={text.noGuardian}
            testID="withdraw-no-guardian"
          />
        ) : null}
        <View style={styles.asset} testID="withdraw-asset">
          <TokenAvatar size="sm" symbol={symbol} {...avatarLogo} />
          <AppText variant="callout" weight="600">
            {text.asset(symbol, props.vaultName)}
          </AppText>
          {props.held === null ? null : (
            <AppText variant="footnote" color="tertiary">
              {`· ${formatBalance(props.held, decimals, symbol)}`}
            </AppText>
          )}
        </View>
        <AmountPad
          value={amountText}
          onChange={setAmountText}
          decimals={decimals}
          symbol={symbol}
          over={over}
          available={
            props.held === null ? null : `${formatBalance(props.held, decimals, symbol)} ${symbol}`
          }
          onPreset={(kind) => {
            const base = props.held ?? 0n;
            const part = kind === 'max' ? base : (base * (kind === 'half' ? 50n : 25n)) / 100n;
            setAmountText(formatTokenDetail(part, decimals).replace(/,/gu, ''));
          }}
          testID="withdraw-amount"
        />
        {over ? (
          <AppText style={[styles.centerText, styles.over]} accessibilityLiveRegion="polite">
            {text.overBalance}
          </AppText>
        ) : null}
        <Button
          label={text.review}
          width="full"
          state={formReady ? 'default' : 'disabled'}
          onPress={() => {
            if (value === null) return;
            setReviewing(true);
            props.onQuote(value, to);
          }}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['4'], paddingBottom: theme.space['8'] },
  asset: {
    alignItems: 'center',
    alignSelf: 'center',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.full,
    flexDirection: 'row',
    gap: theme.space['2'],
    height: theme.size['touch-min-ios'],
    paddingLeft: theme.space['1.5'],
    paddingRight: theme.space['3'],
  },
  done: { alignItems: 'center', gap: theme.space['4'], paddingTop: theme.space['8'] },
  centerText: { textAlign: 'center' },
  over: { color: theme.color.status.danger },
});

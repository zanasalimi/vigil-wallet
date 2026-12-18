import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { isAddress } from 'viem';

import { AmountPad } from '../../components/AmountPad';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { GuardianMark } from '../../components/GuardianMark';
import type { SlowOpPhase } from '../../components/slowOp';
import { TokenAvatar } from '../../components/TokenAvatar';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { formatTokenDetail, formatTokenFixed, parseUnits } from '../../money/amount';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { coinLogo, networkLogoOf } from '../../tokens/logos';
import type { WithdrawQuote } from '../service';
import type { FailReason } from '../types';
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
  | { status: 'done'; hours: number }
  | { status: 'released' };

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
  chainId: number;
  quote: QuoteStatus;
  start: StartStatus;
  phase: SlowOpPhase;
  /** The guardian's part of an early release, shown once the quote asks for it. */
  renderEarly: (value: bigint, to: string) => ReactNode;
  onQuote: (value: bigint, to: string, early: boolean) => void;
  onStart: (value: bigint, to: string) => void;
  onReceive: () => void;
  onKeepWaiting: () => void;
  onCheckLater: () => void;
  onDone: () => void;
  onBack: () => void;
}

/** Amount, then a review that spells out the wait before anything starts. */
export function WithdrawView(props: WithdrawViewProps) {
  const { symbol, decimals } = props;
  const [amountText, setAmountText] = useState('');
  const to = props.ownAddress;
  const [reviewing, setReviewing] = useState(false);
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

  if (props.start.status === 'released') {
    return (
      <Screen padded>
        <View style={styles.done} testID="withdraw-released">
          <GuardianMark size="lg" mood="ok" decorative />
          <AppText variant="title-1" accessibilityRole="header" style={styles.centerText}>
            {text.releasedTitle}
          </AppText>
          <AppText color="secondary" style={styles.centerText}>
            {text.releasedBody}
          </AppText>
          <Button label={text.done} width="full" onPress={props.onDone} />
        </View>
      </Screen>
    );
  }

  if (props.start.status === 'done') {
    return (
      <Screen padded>
        <View style={styles.done} testID="withdraw-done">
          <GuardianMark size="lg" mood="ok" decorative />
          <AppText variant="title-1" accessibilityRole="header" style={styles.centerText}>
            {text.doneTitle}
          </AppText>
          <AppText color="secondary" style={styles.centerText}>
            {text.doneBody(`${String(props.start.hours)} h`, props.guardianName ?? props.vaultName)}
          </AppText>
          <Button label={text.done} width="full" onPress={props.onDone} />
        </View>
      </Screen>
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
      />
    );
  }

  return (
    <Screen padded title={text.title} onBack={props.onBack}>
      <ScrollView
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
              {`· ${formatTokenFixed(props.held, decimals)}`}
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
            props.held === null ? null : `${formatTokenFixed(props.held, decimals)} ${symbol}`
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
            props.onQuote(value, to, false);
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

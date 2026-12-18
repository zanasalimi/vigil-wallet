import { ScrollView, StyleSheet, View } from 'react-native';

import { chainById } from '../../chains/chains';
import { AppText } from '../../components/AppText';
import { Banner } from '../../components/Banner';
import { Button } from '../../components/Button';
import { CheckLine } from '../../components/CheckLine';
import { Disclosure } from '../../components/Disclosure';
import { Enter } from '../../components/Enter';
import { GuardianMark } from '../../components/GuardianMark';
import { HoldButton } from '../../components/HoldButton';
import { Icon } from '../../components/Icon';
import { ProgressLine } from '../../components/ProgressLine';
import { Row } from '../../components/Row';
import { Skeleton } from '../../components/Skeleton';
import { TokenAvatar } from '../../components/TokenAvatar';
import { tokenLogoSizeSmall } from '../../components/metrics';
import { useReducedMotion } from '../../components/useReducedMotion';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { formatFeeCeiling, formatTokenDetail } from '../../money/amount';
import { Screen } from '../../screens/Screen';
import { useRevealedChecks } from '../../screens/send/useRevealedChecks';
import { formatClock, formatDayDate, formatWeekdayClock } from '../../time/time';
import { theme } from '../../theme';
import { coinLogo, networkLogoOf } from '../../tokens/logos';
import { shortAddress } from '../../walletconnect/format';
import type { WithdrawViewProps } from './WithdrawView';

const text = vaultFlowCopy.withdraw;

const checkCount = 3;

function GasMark() {
  return (
    <View
      style={styles.gas}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name="gas" size={theme.size['icon-sm']} color={theme.color.text.primary} />
    </View>
  );
}

function TimerMark() {
  return (
    <View
      style={styles.gas}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name="timer" size={theme.size['icon-sm']} color={theme.color.text.primary} />
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.fact}>
      <AppText variant="subhead" color="secondary">
        {label}
      </AppText>
      <AppText variant="subhead" style={styles.factValue} selectable={false}>
        {value}
      </AppText>
    </View>
  );
}

export interface WithdrawReviewProps extends WithdrawViewProps {
  value: bigint;
  to: string;
  onLeave: () => void;
}

/** What is about to be queued, drawn as the Send review is: the card, Details, then the checks. */
export function WithdrawReview(props: WithdrawReviewProps) {
  const { symbol, decimals, value, to } = props;
  const reduced = useReducedMotion();
  const quote = props.quote.status === 'ready' ? props.quote.quote : null;
  const chain = chainById(props.chainId);
  const testnet = chain.mode === 'testnet';
  const logo = coinLogo(symbol);
  const networkLogo = networkLogoOf(props.chainId);
  const early = quote?.early === true;
  const waitingForGuardian = quote?.needsGuardianFrame === true;
  const working = props.start.status === 'working';
  const short =
    quote !== null && props.feeBalance !== null && props.feeBalance < quote.feeWei
      ? quote.feeWei - props.feeBalance
      : 0n;
  const landed = useRevealedChecks({ resolved: quote !== null, total: checkCount, reduced });
  const checked = landed >= checkCount;
  const blocked = quote === null || short > 0n || props.offline || waitingForGuardian || !checked;
  const guardian = props.guardianName ?? props.vaultName;
  const arrivalMs = quote === null ? 0 : quote.readyAt * 1000;

  return (
    <Screen padded title={text.reviewTitle} onBack={props.onLeave}>
      <ScrollView contentContainerStyle={styles.content} testID="withdraw-review">
        <View style={styles.guardian} testID="withdraw-mascot">
          <GuardianMark mood={quote === null ? 'scan' : 'ok'} size="md" decorative />
        </View>
        {props.offline ? (
          <Banner variant="info" title={vaultFlowCopy.pair.offlineTitle} message={text.offline} />
        ) : null}
        {props.quote.status === 'loading' ? (
          <View testID="withdraw-quote-loading" style={styles.content}>
            <Skeleton text="headline" ratio={0.6} />
            <Skeleton text="callout" ratio={0.8} />
          </View>
        ) : null}
        {props.quote.status === 'error' ? (
          <View style={styles.content} testID="withdraw-quote-error">
            <Banner
              variant="warning"
              title={text.error}
              message={vaultFlowCopy.failure(props.quote.reason)}
            />
            <Button
              label={text.retry}
              variant="secondary"
              width="full"
              onPress={() => {
                props.onQuote(value, to, false);
              }}
            />
          </View>
        ) : null}
        {quote === null ? null : (
          <>
            <Enter>
              <View style={styles.card} testID="withdraw-lines">
                <Row
                  variant="transaction"
                  dense
                  title={text.youWithdraw}
                  subtitle={text.toWallet(props.ownName, shortAddress(to))}
                  leading={
                    <TokenAvatar
                      size="sm"
                      symbol={symbol}
                      {...(logo === undefined ? {} : { logo })}
                      {...(networkLogo === undefined ? {} : { networkLogo })}
                    />
                  }
                  value={`${formatTokenDetail(value, decimals)} ${symbol}`}
                  {...(testnet ? { subValue: text.testCoin(symbol) } : {})}
                />
                {early ? (
                  <Row
                    variant="transaction"
                    dense
                    title={text.arrives}
                    subtitle={text.arrivesNowNote}
                    leading={<TimerMark />}
                    value={text.arrivesNow}
                  />
                ) : (
                  <Row
                    variant="transaction"
                    dense
                    title={text.arrives}
                    subtitle={text.afterWait(quote.hours)}
                    leading={<TimerMark />}
                    value={formatDayDate(arrivalMs)}
                    subValue={formatClock(arrivalMs)}
                  />
                )}
                <Row
                  variant="transaction"
                  dense
                  title={text.network}
                  {...(testnet ? { subtitle: text.testNetworkNote } : {})}
                  leading={
                    <TokenAvatar
                      size="sm"
                      symbol={chain.name}
                      {...(networkLogo === undefined ? {} : { logo: networkLogo })}
                    />
                  }
                  value={chain.name}
                />
                {early ? null : (
                  <Row
                    variant="transaction"
                    dense
                    title={text.fee}
                    subtitle={testnet ? text.feeNoteTest(symbol) : text.feeNote(symbol)}
                    leading={<GasMark />}
                    value={text.feeUpTo(`${formatFeeCeiling(quote.feeWei, decimals)} ${symbol}`)}
                    {...(testnet ? { subValue: text.testCoin(symbol) } : {})}
                  />
                )}
              </View>
            </Enter>
            <Disclosure label={text.details}>
              <Fact label={text.factNetwork} value={`${chain.name} · ${String(chain.id)}`} />
              <Fact
                label={text.factFee}
                value={`${formatFeeCeiling(quote.feeWei, decimals)} ${symbol}`}
              />
              {early ? null : <Fact label={text.factWait} value={text.waitHours(quote.hours)} />}
            </Disclosure>
            <View testID="withdraw-checks" accessibilityRole="list">
              <CheckLine
                label={text.checkAmount}
                value={text.checkAmountOk(symbol)}
                mark="ok"
                resolved
                pendingLabel={text.checking}
                landed={landed > 0}
              />
              <CheckLine
                label={text.checkDestination}
                value={props.ownName}
                mark="ok"
                resolved
                pendingLabel={text.checking}
                landed={landed > 1}
              />
              {early ? null : (
                <CheckLine
                  label={text.checkGuardian(guardian)}
                  value={text.checkGuardianUntil(formatWeekdayClock(arrivalMs))}
                  mark="ok"
                  resolved
                  pendingLabel={text.checking}
                  landed={landed > 2}
                />
              )}
            </View>
            {short > 0n ? (
              <View style={styles.content} testID="withdraw-low-fee">
                <Banner
                  variant="warning"
                  title={text.lowFeeTitle}
                  message={text.lowFee(formatTokenDetail(short, decimals), symbol)}
                />
                <Button
                  label={text.receive}
                  variant="secondary"
                  width="full"
                  onPress={props.onReceive}
                />
              </View>
            ) : null}
            {waitingForGuardian ? (
              <View style={styles.content} testID="withdraw-guardian-step">
                <AppText variant="title-2" accessibilityRole="header">
                  {text.needsGuardian}
                </AppText>
                <AppText color="secondary">{text.needsGuardianBody}</AppText>
                {props.renderEarly(value, to)}
                <Button
                  label={text.waitInstead}
                  variant="secondary"
                  width="full"
                  onPress={() => {
                    props.onQuote(value, to, false);
                  }}
                />
              </View>
            ) : null}
          </>
        )}
        {early ? null : (
          <HoldButton
            verb={text.hold}
            state={
              working
                ? 'loading'
                : props.start.status === 'error'
                  ? 'error'
                  : blocked
                    ? 'disabled'
                    : 'default'
            }
            onConfirm={() => {
              props.onStart(value, to);
            }}
          />
        )}
        {props.start.status === 'error' ? (
          <AppText color="secondary" testID="withdraw-start-error">
            {text.error}
          </AppText>
        ) : null}
        <ProgressLine
          phase={props.phase}
          words={text.working}
          stuckWords={text.stuck}
          actions={[
            { label: text.keepWaiting, onPress: props.onKeepWaiting },
            { label: text.checkLater, onPress: props.onCheckLater },
          ]}
        />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: theme.space['3'], paddingBottom: theme.space['8'] },
  guardian: { alignItems: 'center', paddingTop: theme.space['1.5'] },
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.tile,
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['1.5'],
  },
  gas: {
    alignItems: 'center',
    backgroundColor: theme.color.background['surface-2'],
    borderRadius: theme.radius.full,
    height: tokenLogoSizeSmall,
    justifyContent: 'center',
    width: tokenLogoSizeSmall,
  },
  fact: {
    flexDirection: 'row',
    gap: theme.space['3'],
    justifyContent: 'space-between',
    paddingVertical: theme.space['2'],
  },
  factValue: { flexShrink: 1, textAlign: 'right' },
});

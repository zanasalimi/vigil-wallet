import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Button } from '../../components/Button';
import { GuardianMark } from '../../components/GuardianMark';
import { vaultFlowCopy } from '../../copy/vaultFlows';
import { formatTokenFixed } from '../../money/amount';
import { Screen } from '../../screens/Screen';
import { theme } from '../../theme';
import { formatClock, formatDayDate, formatWeekdayClock } from '../../time/time';
import { UnlockClock, UnlockTicks } from '../tab/UnlockCountdown';
import { useNowSeconds } from '../useNowSeconds';

const text = vaultFlowCopy.withdraw;
const secondMs = 1000;

export interface WithdrawDoneProps {
  value: bigint;
  symbol: string;
  decimals: number;
  /** What this wallet is called, where the money arrives. */
  ownName: string;
  guardianName: string;
  hours: number;
  /** Unix seconds the withdrawal can go through. */
  readyAt: number;
  nowMs: () => number;
  onDone: () => void;
}

/** The wait has started: where and when the money arrives, with the clock running down to it. */
export function WithdrawDone(props: WithdrawDoneProps) {
  const now = useNowSeconds(props.nowMs, secondMs);
  const arrivalMs = props.readyAt * 1000;
  return (
    <Screen padded onBack={props.onDone}>
      <View style={styles.done} testID="withdraw-done">
        <View testID="withdraw-done-mascot">
          <GuardianMark size="lg" mood="ok" decorative />
        </View>
        <AppText variant="title-1" accessibilityRole="header" style={styles.centerText}>
          {text.doneTitle}
        </AppText>
        <AppText color="secondary" style={styles.centerText}>
          {text.doneBody(
            `${formatTokenFixed(props.value, props.decimals)} ${props.symbol}`,
            props.ownName,
            formatDayDate(arrivalMs),
            formatClock(arrivalMs),
            props.guardianName,
          )}
        </AppText>
        <View style={styles.card}>
          <UnlockClock left={props.readyAt - now} />
          <UnlockTicks
            left={props.readyAt - now}
            total={props.hours * 3600}
            startLabel={text.startedNow}
            endLabel={formatWeekdayClock(arrivalMs)}
          />
        </View>
        <Button label={text.done} width="full" onPress={props.onDone} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  done: { alignItems: 'center', gap: theme.space['4'], paddingTop: theme.space['8'] },
  centerText: { textAlign: 'center' },
  card: {
    alignSelf: 'stretch',
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.xl,
    padding: theme.space['4'],
  },
});

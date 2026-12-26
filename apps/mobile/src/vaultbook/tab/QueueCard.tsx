import { StyleSheet, View } from 'react-native';

import { AppText } from '../../components/AppText';
import { Badge } from '../../components/Badge';
import { Button } from '../../components/Button';
import { TokenAvatar } from '../../components/TokenAvatar';
import { vaultTabCopy } from '../../copy/vaults';
import { formatTokenDetail } from '../../money/amount';
import { theme } from '../../theme';
import { coinLogo, networkLogoOf } from '../../tokens/logos';
import { vaultChainId } from '../network';
import type { QueuedWithdrawal } from '../types';
import { dayTime, UnlockClock, UnlockTicks } from './UnlockCountdown';

const text = vaultTabCopy.dashboard.queueCard;

export interface QueueCardProps {
  entry: QueuedWithdrawal;
  symbol: string;
  decimals: number;
  networkName: string;
  delayHours: number;
  /** Unix seconds. */
  now: number;
  onRelease: (nonce: bigint) => void;
}

/** A withdrawal waiting out the vault delay: amount, route, countdown and progress ticks. */
export function QueueCard({
  entry,
  symbol,
  decimals,
  networkName,
  delayHours,
  now,
  onRelease,
}: QueueCardProps) {
  const left = entry.readyAt - now;
  const total = Math.max(1, delayHours * 3600);
  const due = left <= 0;
  const logo = coinLogo(symbol);
  const networkLogo = networkLogoOf(vaultChainId);
  return (
    <View style={styles.card} testID={`queue-${String(entry.nonce)}`}>
      <View style={styles.head}>
        <TokenAvatar
          size="md"
          symbol={symbol}
          {...(logo === undefined ? {} : { logo })}
          {...(networkLogo === undefined ? {} : { networkLogo })}
        />
        <View style={styles.main}>
          <AppText variant="headline">{`Withdraw ${formatTokenDetail(entry.value, decimals)} ${symbol}`}</AppText>
          <AppText variant="callout" color="secondary">
            {text.route(networkName)}
          </AppText>
        </View>
        <Badge variant={due ? 'safe' : 'warning'} label={due ? text.ready : text.queued} />
      </View>
      {due ? (
        <View style={styles.release}>
          <Button
            label={vaultTabCopy.dashboard.release}
            variant="secondary"
            onPress={() => {
              onRelease(entry.nonce);
            }}
          />
        </View>
      ) : (
        <UnlockClock left={left} />
      )}
      <UnlockTicks
        left={left}
        total={total}
        startLabel={text.queuedAt(dayTime(entry.readyAt - total))}
        endLabel={dayTime(entry.readyAt)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: theme.color.background['surface-1'],
    borderRadius: theme.radius.xl,
    padding: theme.space['4'],
  },
  head: { alignItems: 'center', flexDirection: 'row', gap: theme.space['3'] },
  main: { flex: 1, gap: theme.space['0.5'] },
  release: { marginTop: theme.space['4'] },
});

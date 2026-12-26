import { StyleSheet, View } from 'react-native';

import { EmptyState } from '../components/EmptyState';
import { Row } from '../components/Row';
import { walletCopy } from '../copy/wallets';
import { formatTokenList } from '../money/amount';
import { theme } from '../theme';
import { formatCountdown } from '../vaults/format';
import type { VaultSummary } from '../vaultbook/types';
import { shortAddress } from '../walletconnect/format';

export interface VaultActivityProps {
  summary: VaultSummary | undefined;
  symbol: string;
  decimals: number;
  nowSeconds: number;
}

const copy = walletCopy.vaultHome;

/** The withdrawals waiting in a vault. Read-only: stopping or releasing one happens in the vault's own screen. */
export function VaultActivity({ summary, symbol, decimals, nowSeconds }: VaultActivityProps) {
  const queue = summary?.queue ?? [];
  if (queue.length === 0) {
    return (
      <EmptyState
        mood="sleep"
        title={copy.activityEmpty}
        body={copy.activityEmptyBody}
        testID="vault-activity-empty"
      />
    );
  }
  return (
    <View style={styles.list} testID="vault-activity">
      {queue.map((item) => {
        const left = item.readyAt - nowSeconds;
        return (
          <Row
            key={String(item.nonce)}
            variant="transaction"
            title={`${formatTokenList(item.value, decimals)} ${symbol}`}
            subtitle={
              left > 0
                ? copy.activityWaiting(shortAddress(item.to), formatCountdown(left))
                : copy.activityReady(shortAddress(item.to))
            }
            testID={`vault-queue-${String(item.nonce)}`}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({ list: { gap: theme.space['1'] } });

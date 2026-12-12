import { View } from 'react-native';

import { Row } from '../components/Row';
import { SectionHeader } from '../components/SectionHeader';
import { copy } from '../copy/copy';
import { formatTokenDetail } from '../money/amount';
import { theme } from '../theme';
import type { ClosedItem } from '../vaults/queue';

export interface ClosedItemsProps {
  items: readonly ClosedItem[];
  decimals: number;
  symbol: string;
}

/**
 * Withdrawals the vault has dealt with, newest first. The word says what happened, so no colour
 * has to; an item the chain data does not settle says so instead of claiming either end.
 */
export function ClosedItems({ items, decimals, symbol }: ClosedItemsProps) {
  if (items.length === 0) return null;
  return (
    <View style={{ gap: theme.space['3'] }}>
      <SectionHeader title={copy.vault.historyTitle} />
      {items.map((item) => (
        <Row
          key={item.nonce.toString()}
          variant="transaction"
          title={`${formatTokenDetail(item.fields.value, decimals)} ${symbol}`}
          subtitle={copy.vault.closedNote[item.status]}
          badge={{ label: copy.vault.closedStatus[item.status], variant: 'neutral' }}
          surface="card"
          testID={`vault-closed-${item.nonce.toString()}`}
        />
      ))}
    </View>
  );
}

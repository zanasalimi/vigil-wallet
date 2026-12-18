import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';

export interface TokenStat {
  label: string;
  value: string;
}

export interface TokenStatsProps {
  stats: readonly TokenStat[];
  testID?: string;
}

/** Facts about a token in two columns, cells set apart by a hairline as the kit draws them. */
export function TokenStats({ stats, testID = 'token-stats' }: TokenStatsProps) {
  return (
    <View testID={testID} style={styles.grid}>
      {stats.map((stat) => (
        <View
          key={stat.label}
          accessible
          accessibilityLabel={`${stat.label}, ${stat.value}`}
          style={styles.cell}
        >
          <AppText variant="caption" color="tertiary">
            {stat.label}
          </AppText>
          <AppText variant="callout" weight="600" style={styles.value}>
            {stat.value}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    backgroundColor: theme.color.border.hairline,
    borderRadius: theme.radius.row,
    columnGap: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    flexWrap: 'wrap',
    overflow: 'hidden',
    rowGap: StyleSheet.hairlineWidth,
  },
  cell: {
    backgroundColor: theme.color.background['surface-1'],
    flexBasis: '49.8%',
    flexGrow: 1,
    gap: theme.space['1'],
    paddingHorizontal: theme.space['4'],
    paddingVertical: theme.space['3.5'],
  },
  value: { fontVariant: ['tabular-nums'] },
});

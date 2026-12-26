import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { theme } from '../theme';
import { AppText } from './AppText';

export interface PriceDeltaProps {
  /** The size of the move, without a sign: the arrow says the direction. */
  text: string;
  negative: boolean;
  /** The span the move covers, such as "today". Empty while a finger is on the chart. */
  when: string;
  /** What a screen reader says, with the direction in words. */
  label: string;
  testID?: string;
}

/** The change line under a price: an arrow, the size of the move and the span it covers. */
export function PriceDelta({
  text,
  negative,
  when,
  label,
  testID = 'price-delta',
}: PriceDeltaProps) {
  const color = negative ? theme.color.status.danger : theme.color.status.safe;
  return (
    <View accessible accessibilityLabel={label} testID={testID} style={styles.row}>
      <Svg width={theme.space['2.5']} height={theme.space['2.5']} viewBox="0 0 10 10">
        <Path d={negative ? 'M0 2h10L5 9z' : 'M5 1l5 7H0z'} fill={color} />
      </Svg>
      <AppText variant="callout" style={{ color }}>
        {text}
      </AppText>
      {when === '' ? null : (
        <AppText variant="callout" color="tertiary">
          {when}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', flexDirection: 'row', gap: theme.space['1'] },
});

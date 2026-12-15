import { StyleSheet, View } from 'react-native';

import { AppText } from './AppText';
import { splitBalance } from './balance';
import { Odometer, type CellStyle } from './Odometer';

export interface BalanceTextProps {
  /** Already formatted by the shared formatter. */
  text: string;
  /** Rolls the digits when the value changes. Off where a number is only ever replaced. */
  animated?: boolean;
  testID?: string;
}

function cellStyleFor(_char: string, index: number, text: string): CellStyle {
  const { symbol } = splitBalance(text);
  if (index < symbol.length) return { variant: 'title-1', color: 'secondary' };
  const point = text.indexOf('.');
  if (point !== -1 && index >= point) return { variant: 'title-1', color: 'tertiary' };
  return {};
}

/** The big balance: the sign and the cents are smaller and quieter so the whole amount leads. */
export function BalanceText({ text, animated = false, testID }: BalanceTextProps) {
  if (animated) {
    return (
      <View
        accessibilityRole="header"
        accessible
        accessibilityLabel={text}
        {...(testID === undefined ? {} : { testID })}
      >
        <Odometer text={text} variant="display-lg" styleFor={cellStyleFor} />
      </View>
    );
  }
  const { symbol, whole, fraction } = splitBalance(text);
  return (
    <AppText
      variant="display-lg"
      accessibilityRole="header"
      accessibilityLabel={text}
      style={styles.figures}
      {...(testID === undefined ? {} : { testID })}
    >
      {symbol === '' ? null : (
        <AppText variant="title-1" color="secondary" style={styles.small}>
          {symbol}
        </AppText>
      )}
      {whole}
      {fraction === '' ? null : (
        <AppText variant="title-1" color="tertiary" style={styles.small}>
          {fraction}
        </AppText>
      )}
    </AppText>
  );
}

// Nested text has no baseline of its own; the letter spacing of the parent would crowd it.
const styles = StyleSheet.create({
  small: { letterSpacing: 0, fontVariant: ['tabular-nums'] },
  figures: { fontVariant: ['tabular-nums'] },
});

import { StyleSheet, View, type TextStyle } from 'react-native';

import { theme } from '../theme';
import { AppText } from './AppText';
import { splitBalance } from './balance';
import { balanceLine, balanceSymbolScale, balanceTracking } from './metrics';
import { Odometer, type CellStyle } from './Odometer';

export interface BalanceTextProps {
  /** Already formatted by the shared formatter. */
  text: string;
  /** What a screen reader says, when it should differ from the drawn text. */
  label?: string;
  /** Rolls the digits when the value changes. Off where a number is only ever replaced. */
  animated?: boolean;
  /** Colours and arrows a change. Off when the value is another wallet's, which is not a gain or a loss. */
  flash?: boolean;
  testID?: string;
}

const size = theme.typography['display-lg'].fontSize;

// The kit sets the tracking and the line box in em of the balance, and the symbol at 62 percent of
// it. A leading sign is pinned to the top of the line; a unit after the figures sits on their
// baseline, where a raised one would read as an exponent.
const tracking = balanceTracking * size;
const figures: TextStyle = { letterSpacing: 0, lineHeight: balanceLine * size };
const symbol: TextStyle = {
  fontSize: balanceSymbolScale * size,
  letterSpacing: 0,
  lineHeight: balanceLine * balanceSymbolScale * size,
};

function cellStyleFor(char: string, index: number, text: string): CellStyle {
  const { symbol: lead } = splitBalance(text);
  if (index < lead.length) return { color: 'tertiary', style: symbol, top: true };
  // A unit after the figures (ETH) is small and quiet like the currency sign, set off by one space.
  if (/\p{L}/u.test(char)) return { color: 'tertiary', style: symbol };
  const point = text.indexOf('.');
  // The decimal point itself stays as bright as the whole part; only what follows it is dimmed.
  if (point !== -1 && index > point) return { color: 'tertiary', style: figures };
  return { style: figures };
}

/** The big balance: the sign is small and the cents are quiet so the whole amount leads. */
export function BalanceText({
  text,
  label = text,
  animated = false,
  flash = true,
  testID,
}: BalanceTextProps) {
  if (animated) {
    return (
      <View
        accessibilityRole="header"
        accessible
        accessibilityLabel={label}
        {...(testID === undefined ? {} : { testID })}
      >
        <Odometer
          text={text}
          variant="display-lg"
          styleFor={cellStyleFor}
          tracking={tracking}
          flash={flash}
          grouped
        />
      </View>
    );
  }
  const { symbol: lead, whole, fraction } = splitBalance(text);
  return (
    <AppText
      variant="display-lg"
      accessibilityRole="header"
      accessibilityLabel={label}
      style={styles.figures}
      {...(testID === undefined ? {} : { testID })}
    >
      {lead === '' ? null : (
        <AppText variant="display-lg" color="tertiary" style={symbol}>
          {lead}
        </AppText>
      )}
      {whole}
      {fraction === '' ? null : (
        <AppText variant="display-lg" color="tertiary" style={styles.cents}>
          {fraction}
        </AppText>
      )}
    </AppText>
  );
}

// Nested text has no baseline of its own; the letter spacing of the parent would crowd it.
const styles = StyleSheet.create({
  cents: { fontVariant: ['tabular-nums'] },
  figures: { ...figures, letterSpacing: tracking, fontVariant: ['tabular-nums'] },
});

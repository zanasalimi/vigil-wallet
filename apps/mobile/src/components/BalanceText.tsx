import { StyleSheet } from 'react-native';

import { AppText } from './AppText';
import { splitBalance } from './balance';

export interface BalanceTextProps {
  /** Already formatted by the shared formatter. */
  text: string;
  testID?: string;
}

/** The big balance: the sign and the cents are smaller and quieter so the whole amount leads. */
export function BalanceText({ text, testID }: BalanceTextProps) {
  const { symbol, whole, fraction } = splitBalance(text);
  return (
    <AppText
      variant="display-lg"
      accessibilityRole="header"
      accessibilityLabel={text}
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
const styles = StyleSheet.create({ small: { letterSpacing: 0 } });

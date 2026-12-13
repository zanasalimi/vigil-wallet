import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { sanitizeDappText } from '../walletconnect/sanitize';
import { AppText } from './AppText';

export interface UntrustedTextProps {
  /** Host the text came from. */
  origin: string;
  children: string;
  maxLength?: number;
}

const defaultMaxLength = 200;

/** Text written by someone else: sanitised, never a link, and always labelled with its source. */
export function UntrustedText({
  origin,
  children,
  maxLength = defaultMaxLength,
}: UntrustedTextProps) {
  const text = sanitizeDappText(children, maxLength);
  const source = sanitizeDappText(origin, 80);
  return (
    <View
      accessible
      accessibilityLabel={`From ${source}, not written by Vigil: ${text}`}
      style={styles.block}
    >
      <AppText variant="caption" color="secondary" importantForAccessibility="no">
        {`From ${source} · not written by Vigil`}
      </AppText>
      <AppText variant="callout" selectable={false} importantForAccessibility="no">
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    alignSelf: 'stretch',
    gap: theme.space['1'],
    padding: theme.space['3'],
    borderRadius: theme.radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.color.border.hairline,
    backgroundColor: theme.color.background['surface-1'],
  },
});

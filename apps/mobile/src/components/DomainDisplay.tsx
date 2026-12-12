import { StyleSheet, View } from 'react-native';

import { theme } from '../theme';
import { isIdnHost, registrableDomain } from '../walletconnect/domain';
import { unicodeHost } from '../walletconnect/format';
import { sanitizeDappText } from '../walletconnect/sanitize';
import { AppText } from './AppText';

export interface DomainDisplayProps {
  /** Lowercase host, IDNs as A-labels. */
  host: string;
}

/**
 * The identity of a dapp. The part that counts is the registrable domain, so it leads; the
 * whole host follows. Hosts wrap and are never cut short, so nothing hides at the end.
 */
export function DomainDisplay({ host }: DomainDisplayProps) {
  const registrable = registrableDomain(host);
  const idn = isIdnHost(host);
  const unicode = idn ? sanitizeDappText(unicodeHost(host), 253) : null;
  return (
    <View style={styles.container}>
      <View
        testID="domain-monogram"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.monogram}
      >
        <AppText variant="headline">{(registrable[0] ?? '?').toUpperCase()}</AppText>
      </View>
      <AppText
        variant="title-2"
        accessibilityRole="header"
        testID={idn || registrable === host ? 'wc-domain' : undefined}
      >
        {idn ? host : registrable}
      </AppText>
      {!idn && registrable !== host ? (
        <AppText variant="callout" color="secondary" testID="wc-domain">
          {host}
        </AppText>
      ) : null}
      {unicode === null ? null : (
        <AppText variant="footnote" color="secondary">
          {`Shown as ${host}. Its letters look like: ${unicode}`}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: 'stretch', gap: theme.space['1'] },
  monogram: {
    width: theme.size['avatar-token'],
    height: theme.size['avatar-token'],
    borderRadius: theme.size['avatar-token'] / 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: theme.space['2'],
    backgroundColor: theme.color.background['surface-3'],
  },
});

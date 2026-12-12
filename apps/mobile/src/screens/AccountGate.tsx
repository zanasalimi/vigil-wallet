import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { EmptyState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { copy } from '../copy/copy';
import { theme } from '../theme';
import { useAccounts } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { Screen } from './Screen';

/** Waits for the signer's account list and hands the active account to a screen. */
export function AccountGate({ children }: { children: (account: WalletAccount) => ReactNode }) {
  const state = useAccounts();
  if (state.status === 'ready') return <>{children(state.active)}</>;
  return (
    <Screen>
      {state.status === 'loading' ? (
        <View
          style={styles.loading}
          accessible
          accessibilityState={{ busy: true }}
          accessibilityLabel={copy.common.loading}
        >
          <Skeleton width={180} height={44} radius="md" />
          <Skeleton width="100%" height={theme.size['row-min']} radius="md" />
        </View>
      ) : (
        <EmptyState icon="warning" title={copy.account.unavailable} body="" testID="no-account" />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { padding: theme.space['screen-gutter'], gap: theme.space['4'] },
});

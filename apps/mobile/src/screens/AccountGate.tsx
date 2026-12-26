import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { EmptyState } from '../components/EmptyState';
import { Skeleton } from '../components/Skeleton';
import { copy } from '../copy/copy';
import { theme } from '../theme';
import { getAddress } from 'viem';

import type { Wallet } from '../../modules/signer';
import { useAccounts } from '../wallet/context';
import { useHomeSelection } from '../wallet/useHomeSelection';
import type { WalletAccount } from '../wallet/services';
import { Screen, type ScreenProps } from './Screen';

export interface AccountGateProps {
  /**
   * `viewing` shows the wallet picked in the Home pill, a watched one included. `signing` is for a screen
   * that moves money: it always gets a wallet that can sign.
   */
  as?: 'viewing' | 'signing';
  /** The header of the screen being waited for, drawn at once so it does not appear a moment later. */
  frame?: Pick<ScreenProps, 'title' | 'leading' | 'onBack'>;
  children: (account: WalletAccount, wallet: Wallet | null) => ReactNode;
}

/** Waits for the signer's account list and hands the right account to a screen. */
export function AccountGate({ as = 'viewing', frame, children }: AccountGateProps) {
  const state = useAccounts();
  const selection = useHomeSelection();
  if (state.status === 'ready') {
    if (as === 'viewing' && selection !== null) {
      const { lastWallet } = selection;
      return (
        <>
          {children(
            {
              walletId: lastWallet.id,
              address: getAddress(lastWallet.address),
              name: lastWallet.name,
              canSign: lastWallet.canSign,
            },
            lastWallet,
          )}
        </>
      );
    }
    return <>{children(state.active, null)}</>;
  }
  return (
    <Screen {...frame}>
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
        <EmptyState mood="warn" title={copy.account.unavailable} body="" testID="no-account" />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  loading: { padding: theme.space['screen-gutter'], gap: theme.space['4'] },
});

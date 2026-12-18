import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { getAddress } from 'viem';

import { AccountGate } from '../../src/screens/AccountGate';
import { HomeScreen } from '../../src/screens/HomeScreen';
import { withParams } from '../../src/nav/routes';
import { useNav } from '../../src/nav/useNav';
import { useStore } from '../../src/store/store';
import { useWallet } from '../../src/wallet/context';
import { useHomeWallets } from '../../src/wallet/useHomeWallets';

export default function HomeRoute() {
  const nav = useNav();
  const [sent, setSent] = useState(false);
  const wallet = useWallet();
  const wallets = useHomeWallets();
  const reviewPending = useStore(wallet.persona, (data) => data.recoveryPending);
  // The review is offered once after a restore and never gates the wallet.
  useEffect(() => {
    if (reviewPending) nav.open('/recovery');
  }, [reviewPending, nav]);
  // A finished send lands here with its pending row at the top of Activity.
  useFocusEffect(
    useCallback(() => {
      if (nav.takeResult('send') === 'sent') setSent(true);
      return () => {
        setSent(false);
      };
    }, [nav]),
  );
  return (
    <AccountGate>
      {(signing) => (
        <HomeScreen
          // Home shows the wallet that was picked, which can be a watch wallet; the gate's account is the fallback.
          account={
            wallets.selection === null
              ? signing
              : {
                  walletId: wallets.selection.lastWallet.id,
                  address: getAddress(wallets.selection.lastWallet.address),
                  name: wallets.selection.lastWallet.name,
                }
          }
          wallets={wallets}
          onOpenVaultEntry={() => {
            nav.goTo('/vault');
          }}
          vaultNav={{
            withdraw: (id) => {
              nav.open(withParams('/withdraw', { vault: id }));
            },
            receive: (safe) => {
              nav.open(withParams('/receive', { vault: safe }));
            },
            details: (id) => {
              nav.open(`/vault/${encodeURIComponent(id)}`);
            },
            openToken: (row, safe) => {
              nav.open(
                withParams('/token', {
                  chainId: String(row.chainId),
                  token: row.token ?? 'native',
                  vault: safe,
                }),
              );
            },
          }}
          onOpenWallet={(id) => {
            nav.open(withParams('/wallet', { id: String(id) }));
          }}
          showActivity={sent}
          onSend={() => {
            nav.openFlow('send', '/send');
          }}
          onReceive={() => {
            nav.open('/receive');
          }}
          onApprovals={() => {
            nav.goTo('/approvals');
          }}
          onVault={() => {
            nav.goTo('/vault');
          }}
          onAlerts={() => {
            nav.open('/alerts');
          }}
          onScan={() => {
            nav.open('/scan');
          }}
          onOpenToken={(row) => {
            nav.open(
              withParams('/token', { chainId: String(row.chainId), token: row.token ?? 'native' }),
            );
          }}
          onBackUp={() => {
            nav.open('/backup');
          }}
          onProtection={() => {
            nav.open('/protection');
          }}
          onOpenActivity={() => {
            nav.open('/history');
          }}
        />
      )}
    </AccountGate>
  );
}

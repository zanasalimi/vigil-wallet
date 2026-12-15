import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';

import { AccountGate } from '../../src/screens/AccountGate';
import { HomeScreen } from '../../src/screens/HomeScreen';
import { withParams } from '../../src/nav/routes';
import { useNav } from '../../src/nav/useNav';
import { useStore } from '../../src/store/store';
import { useWallet } from '../../src/wallet/context';

export default function HomeRoute() {
  const nav = useNav();
  const [sent, setSent] = useState(false);
  const wallet = useWallet();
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
      {(account) => (
        <HomeScreen
          account={account}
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
          // Protection lives in Settings until it has a screen of its own.
          onProtection={() => {
            nav.goTo('/settings');
          }}
          onOpenActivity={() => {
            nav.open('/history');
          }}
        />
      )}
    </AccountGate>
  );
}

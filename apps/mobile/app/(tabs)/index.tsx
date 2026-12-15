import { useRouter } from 'expo-router';
import { useEffect } from 'react';

import { GuardianScreen } from '../../src/guardian/GuardianScreen';
import { AccountGate } from '../../src/screens/AccountGate';
import { HomeScreen } from '../../src/screens/HomeScreen';
import { useStore } from '../../src/store/store';
import { useWallet } from '../../src/wallet/context';

function WalletHomeRoute() {
  const router = useRouter();
  const wallet = useWallet();
  const reviewPending = useStore(wallet.persona, (data) => data.recoveryPending);
  // The review is offered once after a restore and never gates the wallet.
  useEffect(() => {
    if (reviewPending) router.push('/recovery');
  }, [reviewPending, router]);
  return (
    <AccountGate>
      {(account) => (
        <HomeScreen
          account={account}
          onSend={() => {
            router.push('/send');
          }}
          onReceive={() => {
            router.push('/receive');
          }}
          onApprovals={() => {
            router.navigate('/approvals');
          }}
          onVault={() => {
            router.navigate('/vault');
          }}
          onAlerts={() => {
            router.push('/alerts');
          }}
          onScan={() => {
            router.push('/scan');
          }}
          onOpenToken={(row) => {
            router.push({
              pathname: '/token',
              params: { chainId: String(row.chainId), token: row.token ?? 'native' },
            });
          }}
          onBackUp={() => {
            router.push('/backup');
          }}
          // Protection lives in Settings until it has a screen of its own.
          onProtection={() => {
            router.navigate('/settings');
          }}
          onOpenActivity={() => {
            router.push('/history');
          }}
        />
      )}
    </AccountGate>
  );
}

function GuardianHomeRoute() {
  const router = useRouter();
  return (
    <AccountGate>
      {(account) => (
        <GuardianScreen
          account={account}
          onPair={() => {
            router.push({ pathname: '/pair', params: { role: 'guardian' } });
          }}
          onRelease={() => {
            router.push('/release');
          }}
          onRestore={() => {
            router.push('/guardian-restore');
          }}
        />
      )}
    </AccountGate>
  );
}

/** A guardian phone has no wallet to show, so its home is the one vault it watches. */
export default function HomeRoute() {
  const wallet = useWallet();
  return wallet.vault.installMode() === 'guardian' ? <GuardianHomeRoute /> : <WalletHomeRoute />;
}

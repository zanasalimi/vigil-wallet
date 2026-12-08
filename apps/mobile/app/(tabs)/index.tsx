import { useRouter } from 'expo-router';

import { AccountGate } from '../../src/screens/AccountGate';
import { HomeScreen } from '../../src/screens/HomeScreen';

export default function HomeRoute() {
  const router = useRouter();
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
          onOpenActivity={() => {
            router.push('/history');
          }}
        />
      )}
    </AccountGate>
  );
}

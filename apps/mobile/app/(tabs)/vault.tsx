import { useRouter } from 'expo-router';

import { cooldownHandoff } from '../../src/pairing/handoff';
import { AccountGate } from '../../src/screens/AccountGate';
import { VaultScreen } from '../../src/screens/VaultScreen';

export default function VaultRoute() {
  const router = useRouter();
  return (
    <AccountGate>
      {(account) => (
        <VaultScreen
          account={account}
          onPair={(hours) => {
            cooldownHandoff.put(hours);
            router.push({ pathname: '/pair', params: { role: 'main' } });
          }}
          onRelease={() => {
            router.push('/withdraw');
          }}
          onReplace={() => {
            router.push('/replace');
          }}
          onShowHandover={() => {
            router.push('/handover');
          }}
          onBackUp={() => {
            router.push('/backup');
          }}
          onReceive={() => {
            router.push('/receive');
          }}
        />
      )}
    </AccountGate>
  );
}

import { useRouter } from 'expo-router';

import { cooldownHandoff } from '../src/pairing/handoff';
import { VaultSetupScreen } from '../src/vaultbook/tab/VaultSetupScreen';

export default function VaultSetupRoute() {
  const router = useRouter();
  return (
    <VaultSetupScreen
      nav={{
        created: (hours, name) => {
          cooldownHandoff.put(hours);
          router.replace({ pathname: '/pair', params: { role: 'main', name } });
        },
        backUp: () => {
          router.push('/backup');
        },
        receive: () => {
          router.push('/receive');
        },
        close: () => {
          router.back();
        },
      }}
    />
  );
}

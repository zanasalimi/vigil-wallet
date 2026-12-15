import { useLocalSearchParams, useRouter } from 'expo-router';

import { cooldownHandoff } from '../../src/pairing/handoff';
import { OwnedVaultScreen } from '../../src/vaultbook/tab/OwnedVaultScreen';

export default function OwnedVaultRoute() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  return (
    <OwnedVaultScreen
      vaultId={id ?? ''}
      onBack={() => {
        router.back();
      }}
      nav={{
        withdraw: (vault) => {
          router.push({ pathname: '/withdraw', params: { vault } });
        },
        replace: (vault) => {
          router.push({ pathname: '/replace', params: { vault } });
        },
        handover: (vault) => {
          router.push({ pathname: '/handover', params: { vault } });
        },
        addGuardian: (_vault, hours) => {
          cooldownHandoff.put(hours === 24 ? 24 : 48);
          router.push({ pathname: '/pair', params: { role: 'main' } });
        },
        receive: () => {
          router.push('/receive');
        },
      }}
    />
  );
}

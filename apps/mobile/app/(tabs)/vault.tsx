import { useRouter } from 'expo-router';

import { cooldownHandoff } from '../../src/pairing/handoff';
import { VaultTabScreen } from '../../src/vaultbook/tab/VaultTabScreen';

export default function VaultRoute() {
  const router = useRouter();
  return (
    <VaultTabScreen
      nav={{
        create: () => {
          router.push('/vault-setup');
        },
        openOwned: (id) => {
          router.push({ pathname: '/vault/[id]', params: { id } });
        },
        openGuarded: (vault) => {
          router.push({ pathname: '/guarding/[vault]', params: { vault } });
        },
        join: () => {
          router.push('/join');
        },
        guardAgain: () => {
          router.push('/guardian-restore');
        },
        openNetworks: () => {
          router.push('/networks');
        },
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

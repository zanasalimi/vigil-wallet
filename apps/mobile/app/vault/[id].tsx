import { useLocalSearchParams } from 'expo-router';

import { cooldownHandoff } from '../../src/pairing/handoff';
import { OwnedVaultScreen } from '../../src/vaultbook/tab/OwnedVaultScreen';
import { useNav } from '../../src/nav/useNav';
import { withParams } from '../../src/nav/routes';

export default function OwnedVaultRoute() {
  const nav = useNav();
  const { id } = useLocalSearchParams<{ id?: string }>();
  return (
    <OwnedVaultScreen
      vaultId={id ?? ''}
      onBack={() => {
        nav.back();
      }}
      onOpenAlert={(key) => {
        nav.open(withParams('/alert', { key }));
      }}
      nav={{
        withdraw: (vault) => {
          nav.open(withParams('/withdraw', { vault }));
        },
        deposit: (vault) => {
          nav.open(withParams('/receive', { vault }));
        },
        replace: (vault) => {
          nav.open(withParams('/guardian', { vault }));
        },
        handover: (vault) => {
          nav.open(withParams('/handover', { vault }));
        },
        addGuardian: (_vault, hours) => {
          cooldownHandoff.put(hours === 24 ? 24 : 48);
          nav.open(withParams('/pair', { role: 'main' }));
        },
        move: (vault) => {
          nav.open(withParams('/move-vault', { vault }));
        },
      }}
    />
  );
}

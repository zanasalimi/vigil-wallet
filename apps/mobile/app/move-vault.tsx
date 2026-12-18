import { useLocalSearchParams } from 'expo-router';

import { displayVaultName } from '../src/components/vaultName';
import { useNav } from '../src/nav/useNav';
import { MoveView } from '../src/vaultbook/move/MoveView';
import { useVaultsSnapshot } from '../src/vaultbook/context';

export default function MoveVaultRoute() {
  const nav = useNav();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  const { state } = useVaultsSnapshot();
  const owned =
    state.status === 'ready' ? state.snapshot.owned.find((v) => v.id === vault) : undefined;
  return (
    <MoveView
      vaultName={owned === undefined ? 'your vault' : displayVaultName(owned.name)}
      onBack={() => {
        nav.back();
      }}
      onErase={() => {
        nav.open('/reset');
      }}
    />
  );
}

import { useLocalSearchParams } from 'expo-router';

import { MoveScreen } from '../src/vaultbook/move/MoveScreen';
import { useNav } from '../src/nav/useNav';

export default function MoveVaultRoute() {
  const nav = useNav();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <MoveScreen
      vaultId={vault ?? ''}
      onBack={() => {
        nav.back();
      }}
    />
  );
}

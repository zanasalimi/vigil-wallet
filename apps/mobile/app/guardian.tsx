import { useLocalSearchParams } from 'expo-router';

import { withParams } from '../src/nav/routes';
import { useNav } from '../src/nav/useNav';
import { GuardianScreen } from '../src/vaultbook/guardian/GuardianScreen';

export default function GuardianRoute() {
  const nav = useNav();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  const vaultId = vault ?? '';
  return (
    <GuardianScreen
      vaultId={vaultId}
      onChoose={() => {
        nav.open(withParams('/replace', { vault: vaultId }));
      }}
      onBack={() => {
        nav.back();
      }}
    />
  );
}

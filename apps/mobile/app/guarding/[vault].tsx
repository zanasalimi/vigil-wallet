import { useLocalSearchParams } from 'expo-router';

import { GuardingDetailScreen } from '../../src/vaultbook/tab/GuardingDetailScreen';
import { withParams } from '../../src/nav/routes';
import { useNav } from '../../src/nav/useNav';

export default function GuardingRoute() {
  const nav = useNav();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <GuardingDetailScreen
      vaultId={vault ?? ''}
      nav={{
        back: () => {
          nav.back();
        },
        alert: (key) => {
          nav.open(withParams('/alert', { key }));
        },
        receive: () => {
          nav.open('/receive');
        },
        release: () => {
          nav.open('/release');
        },
        wallet: (id) => {
          nav.open(withParams('/wallet', { id: String(id) }));
        },
      }}
    />
  );
}

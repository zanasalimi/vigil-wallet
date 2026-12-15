import { useLocalSearchParams } from 'expo-router';

import { GuardingDetailScreen } from '../../src/vaultbook/tab/GuardingDetailScreen';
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
        receive: () => {
          nav.open('/receive');
        },
        release: () => {
          router.push('/release');
        },
      }}
    />
  );
}

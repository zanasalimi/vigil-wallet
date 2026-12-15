import { useLocalSearchParams, useRouter } from 'expo-router';

import { GuardingDetailScreen } from '../../src/vaultbook/tab/GuardingDetailScreen';

export default function GuardingRoute() {
  const router = useRouter();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <GuardingDetailScreen
      vaultId={vault ?? ''}
      nav={{
        back: () => {
          router.back();
        },
        receive: () => {
          router.push('/receive');
        },
        release: () => {
          router.push('/release');
        },
      }}
    />
  );
}

import { useLocalSearchParams, useRouter } from 'expo-router';

import { WithdrawScreen } from '../src/vaultbook/withdraw/WithdrawScreen';

export default function WithdrawRoute() {
  const router = useRouter();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <WithdrawScreen
      vaultId={vault ?? ''}
      onReceive={() => {
        router.push('/receive');
      }}
      onClose={() => {
        router.back();
      }}
    />
  );
}

import { useRouter } from 'expo-router';

import { RecoveryScreen } from '../src/vaultbook/actions/RecoveryScreen';

export default function RecoveryRoute() {
  const router = useRouter();
  return (
    <RecoveryScreen
      onFinish={() => {
        router.back();
      }}
    />
  );
}

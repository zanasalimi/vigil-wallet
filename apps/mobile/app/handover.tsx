import { useLocalSearchParams, useRouter } from 'expo-router';

import { HandoverScreen } from '../src/vaultbook/handover/HandoverScreen';

export default function HandoverRoute() {
  const router = useRouter();
  const { vault } = useLocalSearchParams<{ vault?: string }>();
  return (
    <HandoverScreen
      vaultId={vault ?? ''}
      onClose={() => {
        router.back();
      }}
    />
  );
}

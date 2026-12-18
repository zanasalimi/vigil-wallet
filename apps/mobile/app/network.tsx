import { useLocalSearchParams } from 'expo-router';

import { NetworkDetailScreen } from '../src/screens/NetworkDetailScreen';
import { useNav } from '../src/nav/useNav';

export default function NetworkRoute() {
  const nav = useNav();
  const params = useLocalSearchParams<{ chainId: string }>();
  return (
    <NetworkDetailScreen
      chainId={Number(params.chainId)}
      onBack={() => {
        nav.back();
      }}
    />
  );
}

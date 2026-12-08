import { useRouter } from 'expo-router';

import { NetworkSettingsScreen } from '../src/screens/NetworkSettingsScreen';

export default function NetworksRoute() {
  const router = useRouter();
  return (
    <NetworkSettingsScreen
      onBack={() => {
        router.back();
      }}
    />
  );
}

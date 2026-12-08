import { useRouter } from 'expo-router';

import { SettingsScreen } from '../../src/screens/SettingsScreen';

export default function SettingsRoute() {
  const router = useRouter();
  return (
    <SettingsScreen
      onNetworks={() => {
        router.push('/networks');
      }}
      {...(__DEV__
        ? {
            onVerification: () => {
              router.push('/verification');
            },
          }
        : {})}
    />
  );
}

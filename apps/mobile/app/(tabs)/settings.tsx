import { useRouter } from 'expo-router';

import { SettingsScreen } from '../../src/screens/SettingsScreen';

export default function SettingsRoute() {
  const router = useRouter();
  return (
    <SettingsScreen
      onNetworks={() => {
        router.push('/networks');
      }}
      onConnectedApps={() => {
        router.push('/connected-apps');
      }}
      onBackup={() => {
        router.push('/backup');
      }}
      onVault={() => {
        router.navigate('/vault');
      }}
      onSecondWallet={() => {
        router.push('/decoy');
      }}
      onReset={() => {
        router.push('/reset');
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

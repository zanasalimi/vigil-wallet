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
      onChangePassword={() => {
        router.push('/change-password');
      }}
      onAdvancedSecurity={() => {
        router.push('/advanced-security');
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

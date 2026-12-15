import { SettingsScreen } from '../../src/screens/SettingsScreen';
import { useNav } from '../../src/nav/useNav';

export default function SettingsRoute() {
  const nav = useNav();
  return (
    <SettingsScreen
      onNetworks={() => {
        nav.open('/networks');
      }}
      onConnectedApps={() => {
        nav.open('/connected-apps');
      }}
      onBackup={() => {
        nav.open('/backup');
      }}
      onChangePassword={() => {
        nav.open('/change-password');
      }}
      onAdvancedSecurity={() => {
        nav.open('/advanced-security');
      }}
      onProtection={() => {
        nav.open('/protection');
      }}
      onReset={() => {
        nav.open('/reset');
      }}
      {...(__DEV__
        ? {
            onVerification: () => {
              nav.open('/verification');
            },
          }
        : {})}
    />
  );
}

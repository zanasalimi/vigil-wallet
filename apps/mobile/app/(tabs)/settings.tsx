import { SettingsScreen } from '../../src/screens/SettingsScreen';
import { useNav } from '../../src/nav/useNav';
import { withParams } from '../../src/nav/routes';

export default function SettingsRoute() {
  const nav = useNav();
  return (
    <SettingsScreen
      onOpenWallet={(id) => {
        nav.open(withParams('/wallet', { id: String(id) }));
      }}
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
    />
  );
}

import { useLocalSearchParams } from 'expo-router';

import { BackupScreen } from '../src/screens/BackupScreen';
import { useNav } from '../src/nav/useNav';
import { withParams } from '../src/nav/routes';

export default function BackupRoute() {
  const nav = useNav();
  const { failed } = useLocalSearchParams<{ failed?: string }>();
  return (
    <BackupScreen
      failed={failed === '1'}
      onBack={() => {
        nav.back();
      }}
      onShowGuardianWords={() => {
        nav.open(withParams('/guardian-words', { mode: 'show' }));
      }}
      onSaveFile={() => {
        nav.open('/backup-file');
      }}
    />
  );
}

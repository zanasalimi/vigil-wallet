import { useRouter } from 'expo-router';

import { BackupScreen } from '../src/screens/BackupScreen';

export default function BackupRoute() {
  const router = useRouter();
  return (
    <BackupScreen
      onBack={() => {
        router.back();
      }}
      onShowGuardianWords={() => {
        router.push({ pathname: '/guardian-words', params: { mode: 'show' } });
      }}
      onCheckGuardianWords={() => {
        router.push({ pathname: '/guardian-words', params: { mode: 'check' } });
      }}
      onRestoreGuardianWords={() => {
        router.push('/guardian-words-restore');
      }}
    />
  );
}

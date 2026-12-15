import { useRouter } from 'expo-router';

import { MigrationScreen } from '../src/vaultbook/actions/MigrationScreen';

export default function MigrationRoute() {
  const router = useRouter();
  return (
    <MigrationScreen
      onBackUpWallet={() => {
        router.push('/backup');
        return Promise.resolve();
      }}
      onOpen={() => {
        router.replace('/');
      }}
    />
  );
}

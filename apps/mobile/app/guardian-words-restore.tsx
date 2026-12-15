import { useRouter } from 'expo-router';

import { GuardianWordsRestore } from '../src/guardian/GuardianWordsRestore';

export default function GuardianWordsRestoreRoute() {
  const router = useRouter();
  return (
    <GuardianWordsRestore
      onRestored={() => {
        router.replace('/guardian-restore');
      }}
      onWalletWords={() => {
        router.back();
      }}
      onBack={() => {
        router.back();
      }}
    />
  );
}

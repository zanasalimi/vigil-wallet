import { GuardianWordsRestore } from '../src/guardian/GuardianWordsRestore';
import { useNav } from '../src/nav/useNav';

export default function GuardianWordsRestoreRoute() {
  const nav = useNav();
  return (
    <GuardianWordsRestore
      onRestored={() => {
        nav.replace('/guardian-restore');
      }}
      onWalletWords={() => {
        nav.back();
      }}
      onBack={() => {
        nav.back();
      }}
    />
  );
}

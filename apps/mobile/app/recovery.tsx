import { useRouter } from 'expo-router';

import { RecoveryReview } from '../src/recovery/RecoveryReview';
import { AccountGate } from '../src/screens/AccountGate';

export default function RecoveryRoute() {
  const router = useRouter();
  return (
    <AccountGate>
      {(account) => (
        <RecoveryReview
          account={account}
          candidates={[]}
          onApprovals={() => {
            router.replace('/approvals');
          }}
          onGuardian={() => {
            router.replace('/');
          }}
          onFinish={() => {
            router.back();
          }}
        />
      )}
    </AccountGate>
  );
}

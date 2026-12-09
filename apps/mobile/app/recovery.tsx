import { useRouter } from 'expo-router';
import { useState } from 'react';

import { RecoveryReview } from '../src/recovery/RecoveryReview';
import { AccountGate } from '../src/screens/AccountGate';
import { storedCandidates } from '../src/vaults/recovery';
import { useWallet } from '../src/wallet/context';

export default function RecoveryRoute() {
  const router = useRouter();
  const wallet = useWallet();
  // Fixed at the first render: a vault the review keeps must not start a second check of itself.
  const [candidates] = useState(() => storedCandidates(wallet.persona.get()));
  return (
    <AccountGate>
      {(account) => (
        <RecoveryReview
          account={account}
          candidates={candidates}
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

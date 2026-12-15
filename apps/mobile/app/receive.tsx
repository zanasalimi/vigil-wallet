import { useState } from 'react';

import { ReceiveScreen } from '../src/screens/ReceiveScreen';
import { useAccounts } from '../src/wallet/context';
import { useNav } from '../src/nav/useNav';

function ReceiveAccount({ onRetry }: { onRetry: () => void }) {
  const nav = useNav();
  const accounts = useAccounts();
  return (
    <ReceiveScreen
      account={accounts.status === 'ready' ? accounts.active : null}
      failed={accounts.status === 'unavailable'}
      onRetry={onRetry}
      onBackUp={() => {
        nav.replace('/backup');
      }}
      onBack={() => {
        nav.back();
      }}
    />
  );
}

export default function ReceiveRoute() {
  // A new key restarts the account read, which is what Try again means here.
  const [attempt, setAttempt] = useState(0);
  return (
    <ReceiveAccount
      key={attempt}
      onRetry={() => {
        setAttempt((value) => value + 1);
      }}
    />
  );
}

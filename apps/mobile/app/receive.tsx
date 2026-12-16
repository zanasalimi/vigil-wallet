import { useState } from 'react';

import { ModalSheet } from '../src/components/ModalSheet';
import { ReceiveScreen } from '../src/screens/ReceiveScreen';
import { useAccounts } from '../src/wallet/context';
import { useNav } from '../src/nav/useNav';

function ReceiveAccount({ onRetry, onBack }: { onRetry: () => void; onBack: () => void }) {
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
      onBack={onBack}
    />
  );
}

export default function ReceiveRoute() {
  // A new key restarts the account read, which is what Try again means here.
  const [attempt, setAttempt] = useState(0);
  const nav = useNav();
  return (
    <ModalSheet
      onClosed={() => {
        nav.back();
      }}
    >
      {(dismiss) => (
        <ReceiveAccount
          key={attempt}
          onBack={dismiss}
          onRetry={() => {
            setAttempt((value) => value + 1);
          }}
        />
      )}
    </ModalSheet>
  );
}

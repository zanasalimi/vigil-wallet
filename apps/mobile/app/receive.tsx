import { useState } from 'react';

import { ModalSheet } from '../src/components/ModalSheet';
import { ReceiveScreen } from '../src/screens/ReceiveScreen';
import { useLocalSearchParams } from 'expo-router';
import { getAddress } from 'viem';

import { useAccounts } from '../src/wallet/context';
import { useHomeSelection } from '../src/wallet/useHomeSelection';
import { useWallets } from '../src/wallet/useWallets';
import { useNav } from '../src/nav/useNav';

function ReceiveAccount({ onRetry, onBack }: { onRetry: () => void; onBack: () => void }) {
  const nav = useNav();
  const accounts = useAccounts();
  const picked = useHomeSelection();
  const { state } = useWallets();
  const { wallet: requested } = useLocalSearchParams<{ wallet?: string }>();
  // The detail screen names the wallet it is about; every other way in shows the one picked on Home.
  const listed = state.status === 'ready' ? state.wallets : [];
  const shown =
    listed.find((entry) => String(entry.id) === requested) ?? picked?.lastWallet ?? null;
  const account =
    shown === null
      ? accounts.status === 'ready'
        ? accounts.active
        : null
      : { walletId: shown.id, address: getAddress(shown.address), name: shown.name };
  return (
    <ReceiveScreen
      account={account}
      watchOnly={shown?.kind === 'watch'}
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

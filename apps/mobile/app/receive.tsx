import { useState } from 'react';

import { ModalSheet } from '../src/components/ModalSheet';
import { ReceiveScreen } from '../src/screens/ReceiveScreen';
import { useLocalSearchParams } from 'expo-router';
import { getAddress } from 'viem';

import { useAccounts } from '../src/wallet/context';
import { useHomeSelection, useVaultEntries } from '../src/wallet/useHomeSelection';
import { walletCopy } from '../src/copy/wallets';
import { useWallets } from '../src/wallet/useWallets';
import { useNav } from '../src/nav/useNav';

function ReceiveAccount({ onRetry, onBack }: { onRetry: () => void; onBack: () => void }) {
  const nav = useNav();
  const accounts = useAccounts();
  const picked = useHomeSelection();
  const { state } = useWallets();
  const {
    wallet: requested,
    vault: requestedVault,
    chain: requestedChain,
  } = useLocalSearchParams<{
    wallet?: string;
    vault?: string;
    chain?: string;
  }>();
  const entries = useVaultEntries();
  const vault = entries.find(
    (entry) => entry.vault.safe.toLowerCase() === requestedVault?.toLowerCase(),
  );
  // The detail screen names the wallet it is about; every other way in shows the one picked on Home.
  const listed = state.status === 'ready' ? state.wallets : [];
  const shown =
    listed.find((entry) => String(entry.id) === requested) ?? picked?.lastWallet ?? null;
  // The vault's address is shown under the wallet that owns it; the screen only needs a name and an address.
  const holder = vault?.owner ?? shown?.id ?? null;
  const account =
    vault !== undefined
      ? holder === null
        ? null
        : { walletId: holder, address: getAddress(vault.vault.safe), name: vault.name }
      : shown === null
        ? accounts.status === 'ready'
          ? accounts.active
          : null
        : { walletId: shown.id, address: getAddress(shown.address), name: shown.name };
  return (
    <ReceiveScreen
      account={account}
      watchOnly={vault === undefined && shown?.kind === 'watch'}
      {...(requestedChain === undefined ? {} : { chainId: Number(requestedChain) })}
      {...(vault === undefined
        ? {}
        : {
            onlyChainId: vault.vault.chainId,
            vaultNote: {
              title: walletCopy.vaultHome.receiveTitle,
              message: walletCopy.vaultHome.receiveNote(vault.delay === '48h' ? 48 : 24),
            },
          })}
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

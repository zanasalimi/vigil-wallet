import { useState } from 'react';

import { supportedChains } from '../chains/chains';
import type { CameraAccess } from '../recovery/VaultSources';
import { useSecureScreen } from '../shell/useSecureScreen';
import { verifyRecoveryCandidate } from '../vaults/recovery';
import { vaultChainId } from '../vaults/useVault';
import { useWallet } from '../wallet/context';
import type { VaultCandidate } from '../wallet/native';
import type { WalletAccount } from '../wallet/services';
import { restoreGuardianVault } from './restore';
import { GuardianRestoreView, type GuardianRestoreStatus } from './RestoreView';

export interface GuardianRestoreScreenProps {
  account: WalletAccount;
  camera: CameraAccess | null;
  onClose: () => void;
}

/** Finds the vault again on a guardian phone restored from its words or file. */
export function GuardianRestoreScreen({ account, camera, onClose }: GuardianRestoreScreenProps) {
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  const [status, setStatus] = useState<GuardianRestoreStatus>({ kind: 'scan' });
  const restore = (candidate: VaultCandidate) => {
    setStatus({ kind: 'checking' });
    void restoreGuardianVault(
      {
        chainId: vaultChainId,
        verify: (entry, address, role) =>
          verifyRecoveryCandidate(
            {
              access: wallet.access,
              vaultCore: wallet.vaultCore,
              chainFor: (id) => supportedChains.find((chain) => chain.id === id) ?? null,
            },
            entry,
            address,
            role,
          ),
        pairRecoverGuardian: wallet.vault.pairRecoverGuardian,
      },
      candidate,
      account.address,
    )
      .then((kind) => {
        setStatus({ kind });
      })
      .catch(() => {
        setStatus({ kind: 'unreadable' });
      });
  };
  return (
    <GuardianRestoreView
      status={status}
      camera={camera}
      onAdd={restore}
      onDone={onClose}
      onRetry={() => {
        setStatus({ kind: 'scan' });
      }}
    />
  );
}

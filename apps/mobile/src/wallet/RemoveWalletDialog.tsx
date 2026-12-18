import { useState } from 'react';

import type { Wallet } from '../../modules/signer';
import { Dialog } from '../components/Dialog';
import { removeCopy } from '../copy/addWallet';
import { signerWalletOps, type WalletOps } from './addWallet';
import { removalFailureMessage } from './removal';

export interface RemoveWalletDialogProps {
  visible: boolean;
  wallet: Wallet;
  /** The wallet's total as a menu row formats it, or null when there is none to mention. */
  balance: string | null;
  vaultName: string | null;
  /** A transfer from this wallet is still pending; the signer refuses and says so. */
  pendingTransfer: boolean;
  /** Connected apps bound to this wallet. They are disconnected before it goes. */
  sessions?: number;
  /** Ends those sessions on this phone. Failing to reach the relay is not a failure here. */
  onEndSessions?: () => Promise<void>;
  onClose: () => void;
  onRemoved: () => void;
  ops?: Pick<WalletOps, 'remove'>;
}

/** Removing a wallet from this phone. Funds stay on the network; only the entry (and an imported key) goes. */
export function RemoveWalletDialog({
  visible,
  wallet,
  balance,
  vaultName,
  pendingTransfer,
  sessions = 0,
  onEndSessions,
  onClose,
  onRemoved,
  ops = signerWalletOps,
}: RemoveWalletDialogProps) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const watch = wallet.kind === 'watch';
  const imported = wallet.kind === 'imported';

  const holds =
    balance === null || watch
      ? null
      : imported
        ? removeCopy.holdsImported(balance)
        : removeCopy.holdsDerived(balance);
  const lead = watch ? removeCopy.watch : imported ? removeCopy.imported : removeCopy.derived;
  const apps = sessions > 0 && !watch ? removeCopy.sessions(sessions) : null;
  const body = [lead, holds, apps, error].filter((line): line is string => line !== null).join(' ');

  async function remove() {
    if (running) return;
    setRunning(true);
    setError(null);
    try {
      // The sessions go first and stay gone even if the removal then fails, so no app keeps asking a wallet that may vanish.
      await onEndSessions?.();
      const result = await ops.remove(wallet.id, pendingTransfer);
      setRunning(false);
      if (result === 'removed') {
        onRemoved();
        return;
      }
      setError(removalFailureMessage(result, wallet, vaultName));
    } catch {
      setRunning(false);
      setError(removeCopy.failed);
    }
  }

  return (
    <Dialog
      visible={visible}
      variant={watch ? 'neutral' : 'destructive'}
      icon={watch ? 'eye' : 'delete'}
      title={watch ? removeCopy.watchTitle(wallet.name) : removeCopy.title(wallet.name)}
      body={body}
      confirm={{
        label: watch
          ? removeCopy.stopWatching
          : imported
            ? removeCopy.removeAndKey(wallet.name)
            : removeCopy.remove,
        onPress: () => {
          void remove();
        },
      }}
      cancel={{ label: removeCopy.cancel, onPress: onClose }}
      confirmState={running ? 'loading' : 'default'}
      testID="remove-dialog"
    />
  );
}

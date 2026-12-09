import { useCallback, useEffect, useState } from 'react';

import { chainById } from '../chains/chains';
import { useSecureScreen } from '../shell/useSecureScreen';
import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';
import type { WalletAccount } from '../wallet/services';
import { confirmHandover, loadHandover } from './handover';
import { HandoverView } from './HandoverView';
import { vaultChainId } from './useVault';

export interface HandoverScreenProps {
  account: WalletAccount;
  onClose: () => void;
}

/** Shows the vault code to a replaced guardian, as often as needed until the user confirms it joined. */
export function HandoverScreen({ account, onClose }: HandoverScreenProps) {
  const wallet = useWallet();
  useSecureScreen(wallet.vault);
  const chainId = chainById(vaultChainId).id;
  const record = useStore(wallet.persona, (data) =>
    data.vaults.find(
      (entry) =>
        entry.config.chainId === chainId &&
        entry.config.owner.toLowerCase() === account.address.toLowerCase(),
    ),
  );
  const safe = record?.config.safe;
  const [parts, setParts] = useState<readonly string[] | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (safe === undefined) return undefined;
    let current = true;
    setParts(undefined);
    void loadHandover(wallet.vault, chainId, safe).then((loaded) => {
      if (current) setParts(loaded);
    });
    return () => {
      current = false;
    };
  }, [wallet.vault, chainId, safe, attempt]);

  const retry = useCallback(() => {
    setAttempt((count) => count + 1);
  }, []);

  return (
    <HandoverView
      parts={safe === undefined ? null : parts}
      onRetry={retry}
      onShare={(text) => {
        void wallet.platform.shareText(text);
      }}
      onConfirm={() => {
        if (safe !== undefined) confirmHandover(wallet.persona, safe);
        onClose();
      }}
      onClose={onClose}
    />
  );
}

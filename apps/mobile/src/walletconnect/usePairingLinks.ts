import { useEffect } from 'react';

import { useWallet } from '../wallet/context';
import { pairingFailureCopy } from './copy';
import type { LinkInbox } from './links';

/**
 * Pairs the code of a link a dapp opened on this phone, as soon as the wallet is unlocked. A
 * link that arrived while locked waited in the inbox; one that arrives now is handled at once.
 */
export function usePairingLinks(inbox: LinkInbox, onFailure: (message: string) => void): void {
  const wallet = useWallet();

  useEffect(() => {
    const drain = () => {
      const uri = inbox.take();
      if (uri === null) return;
      void wallet.walletConnect.pair(uri).then((paired) => {
        if (!paired.ok) onFailure(pairingFailureCopy[paired.code]);
      });
    };
    drain();
    return inbox.subscribe(drain);
  }, [inbox, onFailure, wallet]);
}

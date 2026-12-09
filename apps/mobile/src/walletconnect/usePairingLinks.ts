import { useEffect } from 'react';

import { useWallet } from '../wallet/context';
import { pairingFailureCopy } from './copy';
import type { LinkInbox } from './links';

/**
 * Pairs the code of a link a dapp opened on this phone, as soon as the wallet is unlocked. A
 * link that arrived while locked waited in the inbox; one that arrives now is handled at once.
 *
 * With auto-lock set to immediately, the lock can land right after a link is taken. A pairing
 * the lock cut short goes back to the inbox so the next unlock opens it, with its original
 * arrival time so the wait limit still counts from the link, not from the lock.
 */
export function usePairingLinks(inbox: LinkInbox, onFailure: (message: string) => void): void {
  const wallet = useWallet();

  useEffect(() => {
    let active = true;
    const drain = () => {
      const link = inbox.take();
      if (link === null) return;
      void wallet.walletConnect.pair(link.uri).then((paired) => {
        if (paired.ok) return;
        if (active) onFailure(pairingFailureCopy[paired.code]);
        else if (paired.code === 'relay_unreachable') inbox.put(link.uri, link.receivedAtMs);
      });
    };
    drain();
    const unsubscribe = inbox.subscribe(drain);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [inbox, onFailure, wallet]);
}

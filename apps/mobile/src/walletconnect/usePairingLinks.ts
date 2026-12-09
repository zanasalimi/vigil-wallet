import { useEffect } from 'react';

import { useWallet } from '../wallet/context';
import { pairingFailureCopy } from './copy';
import type { LinkInbox } from './links';

/**
 * Pairs the code of a link a dapp opened on this phone, as soon as the wallet is unlocked. A
 * link that arrived while locked waited in the inbox; one that arrives now is handled at once.
 *
 * With auto-lock set to immediately, the lock can land right after a link is taken. A pairing
 * that never reached the client goes back to the inbox so the next unlock opens it, with its
 * original arrival time. Once the client has begun pairing it has stored the topic and key under
 * this persona, so the link is discarded: handing it to another persona's client would link
 * the two at the relay.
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
        else if (paired.code === 'not_started') inbox.put(link.uri, link.receivedAtMs);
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

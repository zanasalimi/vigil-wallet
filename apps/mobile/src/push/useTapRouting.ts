import { useEffect } from 'react';

import { alertsController } from '../alerts/useAlerts';
import { useWallet } from '../wallet/context';
import { routeForTap, type TapRoute } from './route';
import type { TapInbox } from './tapInbox';

/**
 * Sends the user where a tapped notification should lead, once the wallet is unlocked. A tap
 * during the lock screen waited in the inbox, so the route never skips the PIN. The feed is
 * fetched on the way, which is the wake's job anyway and fills the screen the user lands on.
 */
export function useTapRouting(inbox: TapInbox, navigate: (route: TapRoute) => void): void {
  const wallet = useWallet();

  useEffect(() => {
    const drain = () => {
      if (!inbox.take()) return;
      navigate(routeForTap(wallet.vault.installMode()));
      void alertsController(wallet).refresh('wake');
    };
    drain();
    return inbox.subscribe(drain);
  }, [inbox, navigate, wallet]);
}

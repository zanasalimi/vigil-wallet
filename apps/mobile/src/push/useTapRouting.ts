import { useEffect } from 'react';

import { alertsController } from '../alerts/useAlerts';
import { useVaultsService } from '../vaultbook/context';
import { useWallet } from '../wallet/context';
import { routeForTap, type TapRoute } from './route';
import type { TapInbox } from './tapInbox';

/**
 * Sends the user where a tapped notification should lead, once the wallet is unlocked. A tap
 * during the lock screen waited in the inbox, so the route never skips the password. The feed
 * is fetched on the way, which is the wake's job anyway and fills the screen the user lands on.
 */
export function useTapRouting(inbox: TapInbox, navigate: (route: TapRoute) => void): void {
  const wallet = useWallet();
  const service = useVaultsService();

  useEffect(() => {
    const drain = () => {
      if (!inbox.take()) return;
      void (async () => {
        const result = await service.snapshot();
        const vaults = result.ok
          ? [...result.value.owned, ...result.value.guarded].map((vault) => ({
              id: vault.id,
              role: vault.role,
              safe: vault.key.safe,
            }))
          : [];
        navigate(routeForTap(wallet.persona.get().alerts.items, vaults));
        await alertsController(wallet).refresh('wake');
      })();
    };
    drain();
    return inbox.subscribe(drain);
  }, [inbox, navigate, wallet, service]);
}

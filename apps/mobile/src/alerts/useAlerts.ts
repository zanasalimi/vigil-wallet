import { useEffect, useMemo } from 'react';

import { useStore } from '../store/store';
import { createPushRegistrar, type PushRegistrar } from '../push/schedule';
import { findCreationBlock } from '../vaults/creationBlock';
import { useWallet } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { chainById } from '../chains/chains';
import { secureRandom } from '../vaults/padding';
import { queueMemoryFor } from '../vaults/queue';
import { readSlots, storedOrRecordFor } from '../vaults/slots';
import { vaultChainId } from '../vaultbook/network';
import { enabledChains } from '../wallet/settings';
import { syncFilter } from './filterSync';
import { runVaultSlotPlan, withCreationBlocks } from './slotPlan';
import { bookSlots } from './bookSlots';
import { createAlertsController, type AlertsController, type AlertsState } from './controller';
import type { AlertsData } from './types';
import { watchStatus, type WatchStatus } from './watchStatus';

// One controller per unlocked persona: the services object is rebuilt on every unlock, so
// nothing matched under one persona is still in reach under the next.
const controllers = new WeakMap<WalletServices, AlertsController>();

export function alertsController(wallet: WalletServices): AlertsController {
  const existing = controllers.get(wallet);
  if (existing !== undefined) return existing;
  const created = createAlertsController({
    persona: wallet.persona,
    install: wallet.alerts.install,
    storage: wallet.alerts.storage,
    syncFilter: () =>
      syncFilter({
        persona: wallet.persona,
        vaults: () => wallet.alerts.vaultsOf(wallet.persona.get(), wallet.book.store.get().book),
        port: wallet.alerts.filter,
      }),
    health: wallet.alerts.health,
    fetch: wallet.backend.flags,
    access: wallet.access,
    chains: () => enabledChains(wallet.settings.get()),
    vaults: () => wallet.alerts.vaultsOf(wallet.persona.get(), wallet.book.store.get().book),
    slots: () =>
      bookSlots(
        wallet.vault,
        wallet.alerts.vaultsOf(wallet.persona.get(), wallet.book.store.get().book),
        vaultChainId,
      ),
    match: wallet.alerts.matcher,
    nowMs: wallet.nowMs,
  });
  controllers.set(wallet, created);
  return created;
}

/**
 * Registers the install's push token, which only happens once the user has allowed
 * notifications; the registrar checks the permission itself and never prompts.
 */
export function pushRegistrar(wallet: WalletServices): PushRegistrar | null {
  const { notifications } = wallet.alerts;
  if (notifications === null) return null;
  return createPushRegistrar({
    port: notifications,
    register: wallet.backend.registerPush,
    schedule: wallet.alerts.pushSchedule,
    nowMs: wallet.nowMs,
    random: Math.random,
  });
}

export function useAlerts(): {
  data: AlertsData;
  state: AlertsState;
  controller: AlertsController;
} {
  const wallet = useWallet();
  const controller = alertsController(wallet);
  const data = useStore(wallet.persona, (persona) => persona.alerts);
  const state = useStore(controller.state, (value) => value);
  return { data, state, controller };
}

/**
 * Keeps alerts current while the app is open and a persona is unlocked: the signed feed on
 * start and every 30 seconds, then the push token and vault watch renewals. The same code
 * and schedule run in both personas.
 */
const pushCheckMs = 60_000;

export function useAlertsRefresh(): void {
  const wallet = useWallet();
  useEffect(() => {
    const controller = alertsController(wallet);
    const stop = controller.startPolling();
    const registrar = pushRegistrar(wallet);
    // Checked again every minute: a first try that failed is retried on the registrar's backoff,
    // and a permission granted later in Settings is picked up without a restart.
    let ensuring = false;
    const ensure = () => {
      if (registrar === null || ensuring) return;
      ensuring = true;
      void registrar.ensure().finally(() => {
        ensuring = false;
      });
    };
    ensure();
    const ensureTimer = setInterval(ensure, pushCheckMs);
    // A push only wakes the app: the feed is fetched and matched here, never read from the push.
    const stopWake =
      wallet.alerts.wakes?.onWake(() => {
        void controller.refresh('wake');
      }) ?? null;
    const chain = chainById(vaultChainId);
    // The book is read first, so the plan covers the vaults the signer holds and not an empty list.
    void wallet.book
      .refresh()
      .then(async () =>
        runVaultSlotPlan({
          slots: await bookSlots(
            wallet.vault,
            wallet.alerts.vaultsOf(wallet.persona.get(), wallet.book.store.get().book),
            vaultChainId,
          ),
          watches: wallet.persona.get().alerts.watches,
          watch: wallet.backend.watchVault,
          nowMs: wallet.nowMs(),
          random: secureRandom,
          findBlock: async (vault) => {
            const pair = wallet.access.signingPair(chain);
            return pair === null ? null : findCreationBlock(pair, vault.safe);
          },
          rescan: () => controller.rescanNow(),
          prefetch: async () => {
            const pair = wallet.access.signingPair(chain);
            if (pair === null) return;
            const persona = wallet.persona.get();
            const own = wallet.alerts
              .vaultsOf(persona, wallet.book.store.get().book)
              .map((vault) => storedOrRecordFor(persona.vaults, vault));
            await readSlots(
              {
                pair,
                core: wallet.vaultCore,
                vaultQueue: wallet.backend.vaultQueue,
                memory: queueMemoryFor(wallet.book),
              },
              pair,
              vaultChainId,
              own,
            );
          },
        }),
      )
      .then((watches) => {
        const persona = wallet.persona.get();
        // A vault whose creation block was unknown starts its log scan from the one its slot found.
        const vaults = withCreationBlocks(persona.vaults, watches);
        if (
          vaults !== persona.vaults ||
          JSON.stringify(persona.alerts.watches) !== JSON.stringify(watches)
        ) {
          wallet.persona.set((data) => ({
            ...data,
            alerts: { ...data.alerts, watches },
            vaults: withCreationBlocks(data.vaults, watches),
          }));
        }
      });
    return () => {
      stop();
      clearInterval(ensureTimer);
      stopWake?.();
    };
  }, [wallet]);
}

/**
 * Whether the server is watching this persona's vaults, for the status line on the vault and
 * guardian screens. Null when there is nothing to say.
 */
export function useWatchStatus(): WatchStatus | null {
  const wallet = useWallet();
  const persona = useStore(wallet.persona, (value) => value);
  const book = useStore(wallet.book.store, (value) => value.book);
  const vaults = useMemo(
    () => wallet.alerts.vaultsOf(persona, book),
    [wallet.alerts, persona, book],
  );
  return watchStatus(vaults, persona.alerts.watches, wallet.nowMs());
}

import { useEffect } from 'react';
import { Platform } from 'react-native';

import { useWallet } from '../wallet/context';
import { enabledChains } from '../wallet/settings';
import { startProtectionMonitor } from './monitor';
import { createProtectionSource, setProtectionSource } from './source';
import { checkingStatus } from './status';

/**
 * Feeds the one protection status while a persona is unlocked. Both personas gather the same
 * inputs on the same schedule, so nothing about the status tells them apart.
 */
export function useProtectionMonitor(): void {
  const wallet = useWallet();
  useEffect(() => {
    const source = createProtectionSource();
    setProtectionSource(source);
    const { notifications } = wallet.alerts;
    const stop = startProtectionMonitor({
      monotonicMs: () => performance.now(),
      wallMs: wallet.nowMs,
      connectivity: (listener) => wallet.device.subscribe(listener),
      feed: wallet.alerts.feed.observation,
      activeChainIds: () => enabledChains(wallet.settings.get()).map((chain) => chain.id),
      readHead: async (chainId) => {
        const chain = enabledChains(wallet.settings.get()).find((item) => item.id === chainId);
        if (chain === undefined) return null;
        for (const reader of wallet.access.display(chain, 2)) {
          try {
            return (await reader.head()).number;
          } catch {
            // The next endpoint may answer.
          }
        }
        return null;
      },
      permission: notifications === null ? null : () => notifications.permission(),
      pushSchedule: wallet.alerts.pushSchedule,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      // Apple's push service is not set up for this build, so wakes there are best effort.
      iosPushAvailable: false,
      integrity: async () => {
        const reading = await wallet.vault.deviceIntegrity();
        return { device: reading.device, app: reading.app };
      },
      watches: () => wallet.persona.get().alerts.watches,
      onWatchesChange: (listener) => wallet.persona.subscribe(listener),
      publish: (status) => {
        source.set(status);
      },
    });
    return () => {
      stop();
      source.set(checkingStatus);
    };
  }, [wallet]);
}

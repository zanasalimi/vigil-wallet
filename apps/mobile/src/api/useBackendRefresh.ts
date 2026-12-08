import { useEffect } from 'react';

import { useStore } from '../store/store';
import { useWallet } from '../wallet/context';

export const phishingRefreshMs = 6 * 60 * 60_000;
export const probeIntervalMs = 60_000;

/**
 * Keeps the backend-fed state current while the app is open: the phishing lists every six
 * hours and the availability check every minute. A device that is offline says nothing about
 * the backend, so the check waits for the network.
 */
export function useBackendRefresh(): void {
  const wallet = useWallet();
  const offline = useStore(wallet.connectivity, (value) => value.offline);

  useEffect(() => {
    void wallet.backend.phishing.refresh();
    const timer = setInterval(() => {
      void wallet.backend.phishing.refresh();
    }, phishingRefreshMs);
    return () => {
      clearInterval(timer);
    };
  }, [wallet]);

  useEffect(() => {
    if (offline) return;
    const timer = setInterval(() => {
      void wallet.backend.probe();
    }, probeIntervalMs);
    return () => {
      clearInterval(timer);
    };
  }, [wallet, offline]);
}

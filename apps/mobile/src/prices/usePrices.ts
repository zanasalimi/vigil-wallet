import { useEffect } from 'react';

import { useSettings, useWallet } from '../wallet/context';

export const priceRefreshMs = 5 * 60_000;

/**
 * Keeps the price list fresh while Home is open in Mainnet mode. A failed or unverifiable
 * response keeps the last prices, which then age on screen. Testnet mode never asks.
 */
export function usePrices(): void {
  const wallet = useWallet();
  const { mode } = useSettings();
  useEffect(() => {
    if (mode !== 'mainnet') return;
    let live = true;
    const load = async () => {
      const result = await wallet.priceClient.list();
      if (live && result.ok) wallet.prices.set(result.snapshot);
    };
    void load();
    const timer = setInterval(() => void load(), priceRefreshMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [mode, wallet]);
}

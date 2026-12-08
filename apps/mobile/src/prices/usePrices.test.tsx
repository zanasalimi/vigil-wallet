import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import { setMode } from '../wallet/settings';
import type { PriceSnapshot } from './prices';
import { priceRefreshMs, usePrices } from './usePrices';

const snapshot: PriceSnapshot = { entries: [], asOfMs: 1 };

function setup(mode: 'testnet' | 'mainnet', list: jest.Mock) {
  const services = testServices({ priceClient: { list, history: jest.fn() } });
  services.settings.set((value) => setMode(value, mode));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WalletProvider services={services}>{children}</WalletProvider>
  );
  return { services, wrapper };
}

describe('usePrices', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('never asks for prices on testnets', async () => {
    const list = jest.fn();
    const { wrapper } = setup('testnet', list);
    await renderHook(
      () => {
        usePrices();
      },
      { wrapper },
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(priceRefreshMs * 2);
    });
    expect(list).not.toHaveBeenCalled();
  });

  it('loads prices on mainnet and again every five minutes', async () => {
    const list = jest.fn(() => Promise.resolve({ ok: true as const, snapshot }));
    const { services, wrapper } = setup('mainnet', list);
    await renderHook(
      () => {
        usePrices();
      },
      { wrapper },
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(services.prices.get()).toBe(snapshot);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(priceRefreshMs);
    });
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('keeps the last prices when a refresh fails', async () => {
    const list = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, snapshot })
      .mockResolvedValue({ ok: false, reason: 'unverified' });
    const { services, wrapper } = setup('mainnet', list);
    await renderHook(
      () => {
        usePrices();
      },
      { wrapper },
    );
    await act(async () => {
      await jest.advanceTimersByTimeAsync(priceRefreshMs + 1);
    });
    expect(services.prices.get()).toBe(snapshot);
  });
});

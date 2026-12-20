import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { fakeReader } from '../../test/fakes/reader';
import { accessWith, testServices } from '../../test/fakes/services';
import { chainsForMode } from '../chains/chains';
import { WalletProvider } from '../wallet/context';
import { useFeeEstimate } from './useFeeEstimate';

const [sepolia, base] = chainsForMode('testnet').filter((chain) =>
  [11155111, 84532].includes(chain.id),
);
if (sepolia === undefined || base === undefined) throw new Error('missing chains');

const head = { number: 100n, timestamp: 1000n, baseFeePerGas: 10n };

describe('useFeeEstimate', () => {
  it('never hands back the answer for another network', async () => {
    let hold = false;
    const reader = fakeReader('a', {
      head: () => (hold ? new Promise(() => undefined) : Promise.resolve(head)),
      priorityFee: () => Promise.resolve(2n),
    });
    const services = testServices({ access: accessWith([reader, reader]) });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WalletProvider services={services}>{children}</WalletProvider>
    );
    const { result, rerender } = await renderHook(
      ({ chain }: { chain: typeof sepolia }) => useFeeEstimate(chain, true),
      { wrapper, initialProps: { chain: sepolia } },
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(result.current.kind).toBe('ready');
    hold = true;
    await rerender({ chain: base });
    expect(result.current).toEqual({ kind: 'loading' });
  });
});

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

const chain = sepolia;
const head = { number: 100n, timestamp: 1000n, baseFeePerGas: 10n };

async function estimateWith(head_: () => Promise<typeof head>) {
  const reader = fakeReader('a', { head: head_, priorityFee: () => Promise.resolve(2n) });
  const services = testServices({ access: accessWith([reader, reader]) });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WalletProvider services={services}>{children}</WalletProvider>
  );
  return renderHook(() => useFeeEstimate(chain, true), { wrapper });
}

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

describe('useFeeEstimate', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  // "Down" keeps Review off, so one burst a node turned away must not end there.
  it('reads again when the fee read is turned away once', async () => {
    jest.useFakeTimers();
    let asked = 0;
    const { result } = await estimateWith(() => {
      asked += 1;
      return asked === 1 ? Promise.reject(new Error('Too Many Requests')) : Promise.resolve(head);
    });
    await wait(3_000);
    expect(result.current.kind).toBe('ready');
  });

  it('is down when the fee read keeps failing', async () => {
    jest.useFakeTimers();
    const { result } = await estimateWith(() => Promise.reject(new Error('down')));
    await wait(9_000);
    expect(result.current).toEqual({ kind: 'down' });
  });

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

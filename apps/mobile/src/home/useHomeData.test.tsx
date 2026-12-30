import { act, render, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import {
  accessWith,
  controllableDevice,
  testAccount,
  testServices,
} from '../../test/fakes/services';
import { fakeReader } from '../../test/fakes/reader';
import { useSlowOp } from '../components/useSlowOp';
import { balanceKey } from '../store/persona';
import { WalletProvider } from '../wallet/context';
import type { WalletServices } from '../wallet/services';
import { useHomeData } from './useHomeData';

const head = { number: 10n, timestamp: 1n, baseFeePerGas: 1n };

const node = (url: string, balance: bigint) =>
  fakeReader(url, {
    head: () => Promise.resolve(head),
    balance: () => Promise.resolve(balance),
    tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
  });

function wrapper(services: WalletServices) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return <WalletProvider services={services}>{children}</WalletProvider>;
  };
}

describe('useHomeData', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('loads balances for every enabled network and stores them for offline use', async () => {
    const services = testServices({
      access: accessWith([node('a', 5n * 10n ** 17n), node('b', 5n * 10n ** 17n)]),
    });
    const { result } = await renderHook(() => useHomeData(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(result.current.model.hero).toMatchObject({ kind: 'native', text: '0.5000 ETH' });
    expect(result.current.model.loaded).toBe(true);
    expect(services.persona.get().balances[balanceKey(11155111, testAccount.address)]?.native).toBe(
      5n * 10n ** 17n,
    );
  });

  it('starts in the loading state before any balance arrives', async () => {
    const services = testServices({
      access: accessWith([fakeReader('a', { head: () => new Promise(() => undefined) })]),
    });
    const { result } = await renderHook(() => useHomeData(testAccount.address), {
      wrapper: wrapper(services),
    });
    expect(result.current.model.loaded).toBe(false);
    expect(result.current.status).toBe('loading');
  });

  it('reports offline when no network answers, keeping cached balances', async () => {
    const services = testServices({ access: accessWith([fakeReader('a')]) });
    const { result } = await renderHook(() => useHomeData(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(result.current.status).toBe('offline');
    expect(services.connectivity.get().offline).toBe(true);
  });

  it('refreshes the active network every 12 seconds and the others every minute', async () => {
    const calls: string[] = [];
    const reader = fakeReader('a', {
      head: () => {
        calls.push('head');
        return Promise.resolve(head);
      },
      balance: () => Promise.resolve(1n),
      tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
    });
    const services = testServices({ access: accessWith([reader]) });
    await renderHook(() => useHomeData(testAccount.address), { wrapper: wrapper(services) });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    const first = calls.length;
    // A lone endpoint is read twice per network (head for each side of the check).
    expect(first).toBe(10);
    services.clock.now += 12_000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(12_000);
    });
    expect(calls.length - first).toBe(2);
    services.clock.now += 48_000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(48_000);
    });
    expect(calls.length - first).toBeGreaterThanOrEqual(10);
  });

  it('reads once for two screens that show the same balances', async () => {
    const calls: string[] = [];
    const reader = fakeReader('a', {
      head: () => {
        calls.push('head');
        return Promise.resolve(head);
      },
      balance: () => Promise.resolve(1n),
      tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
    });
    const services = testServices({ access: accessWith([reader]) });
    await renderHook(() => useHomeData(testAccount.address), { wrapper: wrapper(services) });
    await renderHook(() => useHomeData(testAccount.address), { wrapper: wrapper(services) });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    const first = calls.length;
    expect(first).toBe(10);
    services.clock.now += 12_000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(12_000);
    });
    expect(calls.length - first).toBe(2);
  });

  it('settles on offline when Send opens over Home and no network answers', async () => {
    const services = testServices({
      device: controllableDevice(true),
      access: accessWith([fakeReader('a')]),
    });
    const shown: { home?: string; send?: string } = {};
    function Home() {
      shown.home = useHomeData(testAccount.address).status;
      // Home times the first load, so each change of status is also a change of its own state.
      useSlowOp({ running: shown.home === 'loading' });
      return null;
    }
    function Send() {
      shown.send = useHomeData(testAccount.address).status;
      return null;
    }
    const screens = (sendOpen: boolean) => (
      <WalletProvider services={services}>
        <Home />
        {sendOpen ? <Send /> : null}
      </WalletProvider>
    );
    const { rerender } = await render(screens(false));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(shown).toEqual({ home: 'offline' });
    await rerender(screens(true));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(shown).toEqual({ home: 'offline', send: 'offline' });
  });

  it('does not listen to the connection again on every render', async () => {
    const device = controllableDevice(true);
    const subscribe = jest.spyOn(device, 'subscribe');
    const services = testServices({ device, access: accessWith([node('a', 1n), node('b', 1n)]) });
    const { rerender } = await renderHook(() => useHomeData(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    const before = subscribe.mock.calls.length;
    await rerender(undefined);
    expect(subscribe.mock.calls.length).toBe(before);
  });

  it('pull to refresh reloads every network', async () => {
    let reads = 0;
    const reader = fakeReader('a', {
      head: () => {
        reads += 1;
        return Promise.resolve(head);
      },
      balance: () => Promise.resolve(1n),
      tokenBalances: (_owner, tokens) => Promise.resolve(tokens.map(() => 0n)),
    });
    const services = testServices({ access: accessWith([reader]) });
    const { result } = await renderHook(() => useHomeData(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    const before = reads;
    await act(async () => {
      await result.current.refresh();
    });
    expect(reads - before).toBe(10);
  });

  it('goes offline the moment the device loses its connection, before any read fails', async () => {
    const device = controllableDevice(true);
    const services = testServices({
      device,
      access: accessWith([node('a', 1n), node('b', 1n)]),
    });
    const { result } = await renderHook(() => useHomeData(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(result.current.status).toBe('ready');
    await act(() => {
      device.set(false);
    });
    expect(result.current.status).toBe('offline');
  });

  it('stays offline through a poll while the device has no connection', async () => {
    const device = controllableDevice(false);
    const services = testServices({
      device,
      access: accessWith([node('a', 1n), node('b', 1n)]),
    });
    const { result } = await renderHook(() => useHomeData(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(result.current.status).toBe('offline');
  });

  it('reloads and leaves offline as soon as the connection returns', async () => {
    const device = controllableDevice(false);
    const services = testServices({
      device,
      access: accessWith([node('a', 1n), node('b', 1n)]),
    });
    const { result } = await renderHook(() => useHomeData(testAccount.address), {
      wrapper: wrapper(services),
    });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10);
    });
    await act(async () => {
      device.set(true);
      await jest.advanceTimersByTimeAsync(10);
    });
    expect(result.current.status).toBe('ready');
    expect(services.connectivity.get().offline).toBe(false);
  });
});

import { act, renderHook } from '@testing-library/react-native';

import type { CheckWalletNameResult } from '../../modules/signer';
import { nameCheckDelayMs, useWalletName, type WalletNameState } from './useWalletName';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

const answers = (map: Record<string, CheckWalletNameResult>) =>
  jest.fn((name: string) => Promise.resolve(map[name] ?? ({ status: 'failed' } as const)));

describe('useWalletName', () => {
  it('waits for a pause before it asks, then says ok with the normalised name', async () => {
    const check = answers({ ' Savings ': { status: 'ok', name: 'Savings' } });
    const { result, rerender } = await renderHook<WalletNameState, { text: string }>(
      ({ text }) => useWalletName(text, null, check),
      {
        initialProps: { text: ' Savings ' },
      },
    );
    expect(result.current).toEqual({ status: 'checking' });
    expect(check).not.toHaveBeenCalled();
    await act(() => {
      jest.advanceTimersByTime(nameCheckDelayMs);
    });
    expect(check).toHaveBeenCalledWith(' Savings ', null);
    expect(result.current).toEqual({ status: 'ok', name: 'Savings' });
    await rerender({ text: ' Savings ' });
  });

  it('restarts the wait on every keystroke, so one answer is asked for', async () => {
    const check = answers({ ab: { status: 'ok', name: 'ab' } });
    const { rerender } = await renderHook<WalletNameState, { text: string }>(
      ({ text }) => useWalletName(text, null, check),
      {
        initialProps: { text: 'a' },
      },
    );
    await act(() => {
      jest.advanceTimersByTime(nameCheckDelayMs - 50);
    });
    await rerender({ text: 'ab' });
    await act(() => {
      jest.advanceTimersByTime(nameCheckDelayMs);
    });
    expect(check).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith('ab', null);
  });

  it('reports a refusal as a failure code', async () => {
    const check = answers({ Main: { status: 'name_taken' } });
    const { result } = await renderHook(() => useWalletName('Main', null, check));
    await act(() => {
      jest.advanceTimersByTime(nameCheckDelayMs);
    });
    expect(result.current).toEqual({ status: 'refused', failure: 'name_taken' });
  });

  it('is idle for an empty field until the person types', async () => {
    const check = answers({});
    const { result } = await renderHook(() => useWalletName('', null, check));
    expect(result.current).toEqual({ status: 'idle' });
    await act(() => {
      jest.advanceTimersByTime(nameCheckDelayMs * 2);
    });
    expect(check).not.toHaveBeenCalled();
  });

  it('ignores an answer that arrives after the text changed', async () => {
    let finish: (value: CheckWalletNameResult) => void = () => undefined;
    const slow = jest.fn(
      () =>
        new Promise<CheckWalletNameResult>((resolve) => {
          finish = resolve;
        }),
    );
    const { result, rerender } = await renderHook<WalletNameState, { text: string }>(
      ({ text }) => useWalletName(text, null, slow),
      {
        initialProps: { text: 'old' },
      },
    );
    await act(() => {
      jest.advanceTimersByTime(nameCheckDelayMs);
    });
    await rerender({ text: 'new' });
    await act(() => {
      finish({ status: 'ok', name: 'old' });
    });
    expect(result.current).toEqual({ status: 'checking' });
  });
});

import { act, renderHook } from '@testing-library/react-native';

import { useAsyncAction } from './useAsyncAction';

describe('useAsyncAction', () => {
  it('is running from the call until the task settles', async () => {
    const { result } = await renderHook(() => useAsyncAction());
    let finish: (value: string) => void = () => undefined;
    let outcome: Promise<string> = Promise.resolve('');
    await act(() => {
      outcome = result.current.run(
        () =>
          new Promise<string>((resolve) => {
            finish = resolve;
          }),
      );
    });
    expect(result.current.running).toBe(true);
    await act(async () => {
      finish('done');
      await outcome;
    });
    expect(result.current.running).toBe(false);
    await expect(outcome).resolves.toBe('done');
  });

  it('stops running when the task fails and passes the failure on', async () => {
    const { result } = await renderHook(() => useAsyncAction());
    await act(async () => {
      await expect(result.current.run(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    });
    expect(result.current.running).toBe(false);
  });

  it('does not touch state after the screen is gone', async () => {
    const { result, unmount } = await renderHook(() => useAsyncAction());
    let finish: () => void = () => undefined;
    let outcome: Promise<void> = Promise.resolve();
    await act(() => {
      outcome = result.current.run(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
    });
    await unmount();
    finish();
    await expect(outcome).resolves.toBeUndefined();
  });
});

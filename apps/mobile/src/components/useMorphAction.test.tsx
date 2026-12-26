import { act, renderHook } from '@testing-library/react-native';

import { useMorphAction, type MorphOutcome } from './useMorphAction';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('useMorphAction', () => {
  it('stays busy for at least the minimum, then reports done', async () => {
    const { result } = await renderHook(() => useMorphAction(900));
    expect(result.current.phase).toBe('idle');
    let outcome: MorphOutcome | undefined;
    await act(async () => {
      void result.current
        .run(() => true)
        .then((ok) => {
          outcome = ok;
        });
      await jest.advanceTimersByTimeAsync(400);
    });
    expect(result.current.phase).toBe('busy');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(600);
    });
    expect(result.current.phase).toBe('done');
    expect(outcome).toBe(true);
  });

  it('reports error when the action says no or throws, and allows another try', async () => {
    const { result } = await renderHook(() => useMorphAction(100));
    await act(async () => {
      void result.current.run(() => false);
      await jest.advanceTimersByTimeAsync(150);
    });
    expect(result.current.phase).toBe('error');
    await act(async () => {
      void result.current.run(() => Promise.reject(new Error('no')));
      await jest.advanceTimersByTimeAsync(150);
    });
    expect(result.current.phase).toBe('error');
  });

  it('goes back to idle when the person cancelled, and can be reset', async () => {
    const { result } = await renderHook(() => useMorphAction(100));
    await act(async () => {
      void result.current.run(() => 'cancelled');
      await jest.advanceTimersByTimeAsync(150);
    });
    expect(result.current.phase).toBe('idle');
    await act(async () => {
      void result.current.run(() => true);
      await jest.advanceTimersByTimeAsync(150);
    });
    expect(result.current.phase).toBe('done');
    await act(() => {
      result.current.reset();
    });
    expect(result.current.phase).toBe('idle');
  });

  it('ignores a second run while busy', async () => {
    const { result } = await renderHook(() => useMorphAction(300));
    const action = jest.fn(() => true);
    await act(async () => {
      void result.current.run(action);
      void result.current.run(action);
      await jest.advanceTimersByTimeAsync(400);
    });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('does not set state after it unmounts', async () => {
    const { result, unmount } = await renderHook(() => useMorphAction(300));
    await act(() => {
      void result.current.run(() => true);
    });
    await unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(400);
    });
    expect(result.current.phase).toBe('busy');
  });
});

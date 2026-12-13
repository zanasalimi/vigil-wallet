import { act, renderHook } from '@testing-library/react-native';

import { useRemaining } from './useRemaining';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('useRemaining', () => {
  it('counts down each second and calls onDue once the deadline passes', async () => {
    let now = 1_000;
    const onDue = jest.fn();
    const { result } = await renderHook(() => useRemaining(4_000, () => now, onDue));
    expect(result.current).toBe(3_000);
    now = 3_000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(result.current).toBe(1_000);
    expect(onDue).not.toHaveBeenCalled();
    now = 4_500;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(result.current).toBe(0);
    expect(onDue).toHaveBeenCalled();
  });

  it('is zero and silent with no deadline', async () => {
    const onDue = jest.fn();
    const { result } = await renderHook(() => useRemaining(null, () => 0, onDue));
    await act(async () => {
      await jest.advanceTimersByTimeAsync(5_000);
    });
    expect(result.current).toBe(0);
    expect(onDue).not.toHaveBeenCalled();
  });
});

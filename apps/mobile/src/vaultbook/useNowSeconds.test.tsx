import { act, renderHook } from '@testing-library/react-native';

import { useNowSeconds } from './useNowSeconds';

describe('useNowSeconds', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('starts at the clock in seconds and follows it', async () => {
    let ms = 5_000;
    const { result } = await renderHook(() => useNowSeconds(() => ms));
    expect(result.current).toBe(5);
    ms = 95_000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(30_000);
    });
    expect(result.current).toBe(95);
  });

  it('stops ticking when it unmounts', async () => {
    const clock = jest.fn(() => 1_000);
    const { unmount } = await renderHook(() => useNowSeconds(clock));
    clock.mockClear();
    await unmount();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(90_000);
    });
    expect(clock).not.toHaveBeenCalled();
  });
});

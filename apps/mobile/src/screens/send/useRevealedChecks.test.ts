import { act, renderHook } from '@testing-library/react-native';

import { checkStepMs, firstCheckMs, useRevealedChecks } from './useRevealedChecks';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('useRevealedChecks', () => {
  it('shows nothing until the checks have an answer', async () => {
    const { result } = await renderHook(() => useRevealedChecks({ resolved: false, total: 3 }));
    await act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(0);
  });

  it('reveals one line after the first beat and then one per step', async () => {
    const { result } = await renderHook(() => useRevealedChecks({ resolved: true, total: 3 }));
    expect(result.current).toBe(0);
    await act(() => {
      jest.advanceTimersByTime(firstCheckMs);
    });
    expect(result.current).toBe(1);
    await act(() => {
      jest.advanceTimersByTime(checkStepMs);
    });
    expect(result.current).toBe(2);
    await act(() => {
      jest.advanceTimersByTime(checkStepMs);
    });
    expect(result.current).toBe(3);
    await act(() => {
      jest.advanceTimersByTime(5000);
    });
    expect(result.current).toBe(3);
  });

  it('shows every line at once when motion is reduced', async () => {
    const { result } = await renderHook(() =>
      useRevealedChecks({ resolved: true, total: 3, reduced: true }),
    );
    expect(result.current).toBe(3);
  });

  it('starts over when the scan is run again', async () => {
    const { result, rerender } = await renderHook(
      (props: { resolved: boolean }) => useRevealedChecks({ ...props, total: 3 }),
      { initialProps: { resolved: true } },
    );
    await act(() => {
      jest.advanceTimersByTime(firstCheckMs + 2 * checkStepMs);
    });
    expect(result.current).toBe(3);
    await rerender({ resolved: false });
    expect(result.current).toBe(0);
  });
});

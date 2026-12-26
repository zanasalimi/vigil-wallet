import { act, renderHook } from '@testing-library/react-native';

import { useReducedMotion } from '../components/useReducedMotion';
import { getReduceMotion, reduceMotion, setReduceMotion } from './reduceMotion';

afterEach(async () => {
  await act(() => {
    setReduceMotion(false);
  });
});

describe('reduce motion store', () => {
  it('starts from the system value without waiting for a render', () => {
    expect(getReduceMotion()).toBe(false);
    expect(reduceMotion.value).toBe(false);
  });

  it('keeps the shared value and the plain reader in step', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    expect(getReduceMotion()).toBe(true);
    expect(reduceMotion.value).toBe(true);
  });

  it('gives the hook the current value on its first render', async () => {
    await act(() => {
      setReduceMotion(true);
    });
    const { result } = await renderHook(() => useReducedMotion());
    expect(result.current).toBe(true);
  });

  it('re-renders subscribers when the system setting changes', async () => {
    const { result } = await renderHook(() => useReducedMotion());
    expect(result.current).toBe(false);
    await act(() => {
      setReduceMotion(true);
    });
    expect(result.current).toBe(true);
  });

  it('does not notify when the value is unchanged', async () => {
    const { result } = await renderHook(() => useReducedMotion());
    const before = result.current;
    await act(() => {
      setReduceMotion(false);
    });
    expect(result.current).toBe(before);
  });
});

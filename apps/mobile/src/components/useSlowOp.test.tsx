import { act, renderHook } from '@testing-library/react-native';

import { slowOpTimeouts } from './slowOp';
import { useSlowOp } from './useSlowOp';

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

async function advance(ms: number) {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
}

describe('useSlowOp', () => {
  it('is idle while nothing runs', async () => {
    const { result } = await renderHook(() => useSlowOp({ running: false }));
    expect(result.current).toBe('idle');
  });

  it('stays quiet for the first 300 ms so a quick answer never flashes', async () => {
    const { result } = await renderHook(() => useSlowOp({ running: true }));
    expect(result.current).toBe('quick');
    await advance(299);
    expect(result.current).toBe('quick');
  });

  it('walks the ladder at 300 ms, 2 s, 10 s and the default 15 s', async () => {
    const { result } = await renderHook(() => useSlowOp({ running: true }));
    await advance(300);
    expect(result.current).toBe('working');
    await advance(1700);
    expect(result.current).toBe('explain');
    await advance(8000);
    expect(result.current).toBe('stuck');
    await advance(5000);
    expect(result.current).toBe('timeout');
  });

  it('honours a longer budget for chain reads', async () => {
    const { result } = await renderHook(() =>
      useSlowOp({ running: true, timeoutMs: slowOpTimeouts.chainRead }),
    );
    await advance(20000);
    expect(result.current).toBe('stuck');
    await advance(10000);
    expect(result.current).toBe('timeout');
  });

  it('returns to idle the moment the operation ends and starts over next time', async () => {
    const { result, rerender } = await renderHook(
      (props: { running: boolean }) => useSlowOp({ running: props.running }),
      { initialProps: { running: true } },
    );
    await advance(2500);
    expect(result.current).toBe('explain');
    await rerender({ running: false });
    expect(result.current).toBe('idle');
    await rerender({ running: true });
    expect(result.current).toBe('quick');
  });

  it('starts the ladder again when the caller asks to keep waiting', async () => {
    const { result, rerender } = await renderHook(
      (props: { attempt: number }) => useSlowOp({ running: true, attempt: props.attempt }),
      { initialProps: { attempt: 0 } },
    );
    await advance(10500);
    expect(result.current).toBe('stuck');
    await rerender({ attempt: 1 });
    expect(result.current).toBe('quick');
  });
});

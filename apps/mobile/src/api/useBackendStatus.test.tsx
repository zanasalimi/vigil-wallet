import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { testServices } from '../../test/fakes/services';
import { WalletProvider } from '../wallet/context';
import type { HealthResult } from './health';
import { useBackendStatus } from './useBackendStatus';

afterEach(() => {
  jest.useRealTimers();
});

function setup() {
  const services = testServices();
  let answer: (result: HealthResult) => void = () => undefined;
  jest.spyOn(services.backend, 'health').mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WalletProvider services={services}>{children}</WalletProvider>
  );
  return {
    services,
    wrapper,
    answer: (result: HealthResult) => {
      answer(result);
    },
  };
}

describe('useBackendStatus', () => {
  it('reads checking, then reachable on a good answer', async () => {
    const { wrapper, answer } = setup();
    const { result } = await renderHook(() => useBackendStatus(), { wrapper });
    expect(result.current).toBe('checking');
    await act(() => {
      answer({ kind: 'ok', latencyMs: 5 });
    });
    expect(result.current).toBe('reachable');
  });

  it.each([{ kind: 'fail' }, { kind: 'error' }] as const)(
    'reads unreachable on a %s answer',
    async (answer) => {
      const setupResult = setup();
      const { result } = await renderHook(() => useBackendStatus(), {
        wrapper: setupResult.wrapper,
      });
      await act(() => {
        setupResult.answer(answer);
      });
      expect(result.current).toBe('unreachable');
    },
  );

  it('reads reachable when the check is slow but a signed answer just arrived', async () => {
    const setupResult = setup();
    jest.spyOn(setupResult.services.backend, 'answeredRecently').mockReturnValue(true);
    const { result } = await renderHook(() => useBackendStatus(), {
      wrapper: setupResult.wrapper,
    });
    await act(() => {
      setupResult.answer({ kind: 'error' });
    });
    expect(result.current).toBe('reachable');
  });

  it('still reads unreachable when the server says it is failing', async () => {
    const setupResult = setup();
    jest.spyOn(setupResult.services.backend, 'answeredRecently').mockReturnValue(true);
    const { result } = await renderHook(() => useBackendStatus(), {
      wrapper: setupResult.wrapper,
    });
    await act(() => {
      setupResult.answer({ kind: 'fail' });
    });
    expect(result.current).toBe('unreachable');
  });

  it('gives up waiting at ten seconds', async () => {
    jest.useFakeTimers();
    const { wrapper } = setup();
    const { result } = await renderHook(() => useBackendStatus(), { wrapper });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(9_000);
    });
    expect(result.current).toBe('checking');
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1_000);
    });
    expect(result.current).toBe('unreachable');
  });

  it('reads offline while no network answers', async () => {
    const { services, wrapper } = setup();
    services.connectivity.set({ offline: true });
    const { result } = await renderHook(() => useBackendStatus(), { wrapper });
    expect(result.current).toBe('offline');
  });
});

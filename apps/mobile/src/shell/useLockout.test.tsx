import { act, renderHook } from '@testing-library/react-native';

import { fakeVault } from '../../test/fakes/vault';
import { useLockout } from './useLockout';

beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('useLockout', () => {
  it('starts from the native value and follows it down to zero', async () => {
    const vault = fakeVault();
    vault.lockout = 3000;
    const { result } = await renderHook(() => useLockout(vault));
    expect(result.current).toBe(3000);
    vault.lockout = 2000;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(result.current).toBe(2000);
    vault.lockout = 0;
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    expect(result.current).toBe(0);
  });

  it('reads zero when the signer is unavailable', async () => {
    const vault = fakeVault();
    vault.lockoutRemainingMs = () => {
      throw new Error('no module');
    };
    const { result } = await renderHook(() => useLockout(vault));
    expect(result.current).toBe(0);
  });
});

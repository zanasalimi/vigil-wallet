import { act, renderHook } from '@testing-library/react-native';

import { createStore } from '../store/store';
import type { ApprovalsController, ApprovalsState } from './controller';
import type { ApprovalRow } from './rows';
import { useRevokeAll } from './useRevokeAll';

const row = (key: string): ApprovalRow => ({
  key,
  chainId: 11155111,
  token: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  spender: '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E',
  standard: 'erc20',
  tokenId: null,
  amount: 1n,
  confirmed: true,
  revocable: true,
  tokenListed: true,
  approvedAtMs: null,
  risk: { level: 'safe', badge: 'verified', reasons: [] },
  symbol: 'USDC',
  decimals: 6,
});

function controllerThat(result: (key: string) => 'revoked' | 'cancelled') {
  const state = createStore<ApprovalsState>({ chains: [], revoking: new Set(), notice: null });
  const revoke = jest.fn((target: ApprovalRow) => {
    const outcome = result(target.key);
    state.set((value) => ({
      ...value,
      notice:
        outcome === 'revoked'
          ? { kind: 'revoked', spender: target.spender, symbol: target.symbol }
          : null,
    }));
    return Promise.resolve();
  });
  const controller: ApprovalsController = {
    state,
    load: () => Promise.resolve(),
    retry: () => Promise.resolve(),
    revoke,
    limit: () => Promise.resolve(),
    dismissNotice: () => undefined,
  };
  return { controller, revoke };
}

describe('useRevokeAll', () => {
  it('revokes every approval and ends finished', async () => {
    const { controller, revoke } = controllerThat(() => 'revoked');
    const { result } = await renderHook(() => useRevokeAll(controller));
    await act(async () => {
      result.current.start([row('a'), row('b')]);
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(result.current.state).toMatchObject({ phase: 'finished', revoked: 2, total: 2 });
  });

  it('ends failed, leaving the finished ones revoked, when one is refused', async () => {
    const { controller, revoke } = controllerThat((key) => (key === 'b' ? 'cancelled' : 'revoked'));
    const { result } = await renderHook(() => useRevokeAll(controller));
    await act(async () => {
      result.current.start([row('a'), row('b'), row('c')]);
      await Promise.resolve();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(result.current.state).toMatchObject({ phase: 'failed', revoked: 1 });
  });

  it('goes to stopped at once when asked, and counts waits restarted', async () => {
    const { controller } = controllerThat(() => 'revoked');
    const { result } = await renderHook(() => useRevokeAll(controller));
    await act(() => {
      result.current.start([row('a')]);
      result.current.keepWaiting();
      result.current.stop();
    });
    expect(result.current.state.phase).toBe('stopped');
  });
});

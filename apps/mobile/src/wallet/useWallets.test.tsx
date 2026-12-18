import { act, renderHook, waitFor } from '@testing-library/react-native';

import type { Wallet, WalletId, WalletsChanged, WalletsResult } from '../../modules/signer';
import { useWalletsFrom, type WalletsSource } from './useWallets';

const main: Wallet = {
  id: 0 as WalletId,
  kind: 'derived',
  name: 'Main',
  address: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  canSign: true,
  ownsVault: false,
  accountIndex: 0,
};
const ok = (wallets: Wallet[], extra: Partial<Extract<WalletsResult, { status: 'ok' }>> = {}) =>
  ({
    status: 'ok',
    wallets,
    limit: 8,
    keysExhausted: false,
    discoveryPending: false,
    backupStale: false,
    unlisted: 0,
    ...extra,
  }) satisfies WalletsResult;

function source(first: WalletsResult) {
  let answer = first;
  let notify: ((event: WalletsChanged) => void) | null = null;
  const read = jest.fn(() => Promise.resolve(answer));
  const wired: WalletsSource = {
    read,
    subscribe: (listener) => {
      notify = listener;
      return () => {
        notify = null;
      };
    },
  };
  return {
    wired,
    read,
    change(next: WalletsResult, dropped: WalletsChanged['dropped'] = []) {
      answer = next;
      notify?.({ dropped });
    },
  };
}

describe('useWalletsFrom', () => {
  it('is loading until the signer answers, and then lists the wallets', async () => {
    const waiting: WalletsSource = {
      read: () => new Promise<WalletsResult>(() => undefined),
      subscribe: () => () => undefined,
    };
    const pending = await renderHook(() => useWalletsFrom(waiting));
    expect(pending.result.current.state.status).toBe('loading');
    const { wired } = source(ok([main]));
    const view = await renderHook(() => useWalletsFrom(wired));
    await waitFor(() => {
      expect(view.result.current.state.status).toBe('ready');
    });
    expect(view.result.current.state).toMatchObject({
      limit: 8,
      wallets: [main],
      backupStale: false,
    });
  });

  it('reads again after the signer reports a change and keeps what was dropped', async () => {
    const control = source(ok([main]));
    const view = await renderHook(() => useWalletsFrom(control.wired));
    await waitFor(() => {
      expect(view.result.current.state.status).toBe('ready');
    });
    const second: Wallet = { ...main, id: 1 as WalletId, name: 'Savings', accountIndex: 1 };
    await act(async () => {
      control.change(ok([main, second]), [{ id: 4 as WalletId, name: 'Old' }]);
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(view.result.current.state).toMatchObject({ wallets: [main, second] });
    });
    expect(view.result.current.dropped).toEqual([{ id: 4, name: 'Old' }]);
  });

  it('reports a list it cannot read with the one wallet that still signs', async () => {
    const { wired } = source({ status: 'unreadable', first: main });
    const view = await renderHook(() => useWalletsFrom(wired));
    await waitFor(() => {
      expect(view.result.current.state).toEqual({ status: 'unreadable', first: main });
    });
  });

  it('reports a locked signer, and a signer that fails as locked too', async () => {
    const locked = source({ status: 'locked' });
    const view = await renderHook(() => useWalletsFrom(locked.wired));
    await waitFor(() => {
      expect(view.result.current.state.status).toBe('locked');
    });
    const failing: WalletsSource = {
      read: () => Promise.reject(new Error('gone')),
      subscribe: () => () => undefined,
    };
    const second = await renderHook(() => useWalletsFrom(failing));
    await waitFor(() => {
      expect(second.result.current.state.status).toBe('locked');
    });
  });

  it('stops listening when the screen goes away', async () => {
    const control = source(ok([main]));
    const view = await renderHook(() => useWalletsFrom(control.wired));
    await waitFor(() => {
      expect(view.result.current.state.status).toBe('ready');
    });
    const reads = control.read.mock.calls.length;
    await view.unmount();
    control.change(ok([]));
    expect(control.read.mock.calls.length).toBe(reads);
  });

  it('reads as locked when the signer is not there at all and throws on the call', async () => {
    const missing: WalletsSource = {
      read: () => {
        throw new Error('no signer');
      },
      subscribe: () => {
        throw new Error('no signer');
      },
    };
    const { result } = await renderHook(() => useWalletsFrom(missing));
    await waitFor(() => {
      expect(result.current.state).toEqual({ status: 'locked' });
    });
  });
});

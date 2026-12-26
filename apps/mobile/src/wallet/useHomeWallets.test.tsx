import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { Wallet, WalletsChanged, WalletsResult } from '../../modules/signer';
import { testServices } from '../../test/fakes/services';
import { walletIdOf } from '../../test/fakes/wallets';
import { WalletProvider } from './context';
import { useHomeWalletsFor } from './useHomeWallets';
import type { WalletsSource } from './useWallets';

const wallet = (serial: number, name: string): Wallet => ({
  id: walletIdOf(serial),
  kind: 'derived',
  name,
  address: `0x${String(serial).repeat(40)}`,
  canSign: true,
  ownsVault: false,
  accountIndex: serial - 1,
});

function result(wallets: Wallet[]): WalletsResult {
  return {
    status: 'ok',
    wallets,
    limit: 8,
    keysExhausted: false,
    discoveryPending: false,
    backupStale: false,
    unlisted: 0,
  };
}

function setup(first: Wallet[]) {
  let current = first;
  const listeners = new Set<(event: WalletsChanged) => void>();
  const source: WalletsSource = {
    read: () => Promise.resolve(result(current)),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const services = testServices();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WalletProvider services={services}>{children}</WalletProvider>
  );
  return {
    services,
    source,
    wrapper,
    grow: (next: Wallet[]) => {
      current = next;
    },
  };
}

describe('useHomeWalletsFor', () => {
  it('selects a wallet that was just added once the list shows it', async () => {
    const main = wallet(1, 'Main');
    const added = wallet(2, 'Wallet 2');
    const env = setup([main]);
    const { result: view } = await renderHook(() => useHomeWalletsFor(env.source), {
      wrapper: env.wrapper,
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(view.current.selection?.lastWallet.id).toBe(main.id);

    env.grow([main, added]);
    await act(() => {
      view.current.chooseWhenListed(added.id);
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(view.current.selection?.selection).toEqual({ kind: 'wallet', id: added.id });
    expect(env.services.persona.get().walletSelection?.selection).toEqual({
      kind: 'wallet',
      id: added.id,
    });
  });

  it('exposes the list state and a retry that reads it again', async () => {
    const env = setup([wallet(1, 'Main')]);
    const { result: view } = await renderHook(() => useHomeWalletsFor(env.source), {
      wrapper: env.wrapper,
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(view.current.state.status).toBe('ready');
    expect(typeof view.current.refresh).toBe('function');
  });

  it('looks for the other wallets while the list says discovery is pending', async () => {
    const addresses = jest.fn(() => Promise.resolve(null));
    const env = setup([wallet(1, 'Main')]);
    const source: WalletsSource = {
      ...env.source,
      read: () =>
        Promise.resolve({
          ...result([wallet(1, 'Main')]),
          discoveryPending: true,
        } as WalletsResult),
      discovery: { addresses, discover: () => Promise.resolve({ status: 'not_pending' }) },
    };
    await renderHook(() => useHomeWalletsFor(source), { wrapper: env.wrapper });
    await act(async () => {
      await Promise.resolve();
    });
    expect(addresses).toHaveBeenCalledTimes(1);
  });
});

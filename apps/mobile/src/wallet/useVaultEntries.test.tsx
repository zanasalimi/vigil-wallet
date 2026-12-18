import { act, renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { PairingBook } from '../../modules/signer';
import { testServices } from '../../test/fakes/services';
import { WalletProvider } from './context';
import { useVaultEntries } from './useHomeSelection';

const safe = '0x3333333333333333333333333333333333333333';
const book: PairingBook = {
  pairings: [
    {
      id: 'a',
      role: 'owner',
      key: { kind: 'account', index: 1, walletId: 1 as never },
      own: safe,
      peer: safe,
      peerLabel: 'Ana',
      ownerName: 'Savings',
      chainId: '84532',
      cooldownSecs: 172_800,
      expirationSecs: 604_800,
      createdAt: '0',
      restored: false,
    },
  ],
  vaults: [
    {
      pairingId: 'a',
      role: 'owner',
      state: { kind: 'checked' },
      vault: { chainId: '84532', safe, delay: safe, canceller: safe, guardian: safe, owner: safe },
      legacyKey: false,
    },
  ],
  successors: [],
};

describe('useVaultEntries', () => {
  it('is empty before the signer has been read, then lists the owned vaults', async () => {
    const services = testServices();
    const view = await renderHook(() => useVaultEntries(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <WalletProvider services={services}>{children}</WalletProvider>
      ),
    });
    expect(view.result.current).toEqual([]);
    await act(() => {
      services.book.store.set({ status: 'ok', book });
    });
    expect(view.result.current).toEqual([
      expect.objectContaining({ name: 'Savings', delay: '48h', state: 'ready' }),
    ]);
  });
});

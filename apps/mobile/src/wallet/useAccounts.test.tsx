import { renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { fakeSigner } from '../../test/fakes/signer';
import { testAccount, testServices } from '../../test/fakes/services';
import { signerAccount, walletIdOf } from '../../test/fakes/wallets';
import { setWalletSelection } from '../store/persona';
import { WalletProvider, useAccounts } from './context';

const second = signerAccount(2, '0x2222222222222222222222222222222222222222');

function setup(lastSigning: number | null) {
  const services = testServices({
    signer: fakeSigner({ kind: 'unavailable' }, [testAccount, second]),
  });
  if (lastSigning !== null) {
    services.persona.set((data) =>
      setWalletSelection(data, {
        selection: { kind: 'wallet', id: walletIdOf(lastSigning) },
        lastWallet: walletIdOf(lastSigning),
        lastSigning: walletIdOf(lastSigning),
      }),
    );
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WalletProvider services={services}>{children}</WalletProvider>
  );
  return renderHook(() => useAccounts(), { wrapper });
}

describe('useAccounts', () => {
  it('acts for the first signing wallet until a selection is stored', async () => {
    const { result } = await setup(null);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    if (result.current.status === 'ready')
      expect(result.current.active.walletId).toBe(testAccount.walletId);
  });

  it('acts for the last wallet that signs, so Send and Withdraw follow the pill', async () => {
    const { result } = await setup(2);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    if (result.current.status === 'ready')
      expect(result.current.active.walletId).toBe(walletIdOf(2));
  });

  it('falls back to the first wallet when the stored one is gone', async () => {
    const { result } = await setup(7);
    await waitFor(() => {
      expect(result.current.status).toBe('ready');
    });
    if (result.current.status === 'ready')
      expect(result.current.active.walletId).toBe(testAccount.walletId);
  });
});

import { renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import type { Wallet } from '../../modules/signer';
import { testServices } from '../../test/fakes/services';
import { walletIdOf } from '../../test/fakes/wallets';
import { balanceKey } from '../store/persona';
import { WalletProvider } from './context';
import { useWalletAmounts } from './useWalletAmounts';

const address = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const wallet: Wallet = {
  id: walletIdOf(1),
  kind: 'derived',
  name: 'Main',
  address,
  canSign: true,
  ownsVault: false,
  accountIndex: 0,
};

describe('useWalletAmounts', () => {
  it('reads each wallet from the balances already on the phone', async () => {
    const services = testServices();
    const nowMs = services.nowMs();
    services.persona.set((data) => ({
      ...data,
      balances: {
        ...data.balances,
        [balanceKey(11155111, address)]: {
          chainId: 11155111,
          account: address,
          native: 10n ** 18n,
          nativeAgreement: 'agree',
          tokens: [],
          blockNumber: 1n,
          atMs: nowMs,
        },
      },
    }));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WalletProvider services={services}>{children}</WalletProvider>
    );
    const { result } = await renderHook(() => useWalletAmounts(), { wrapper });
    expect(result.current(wallet)).toEqual({ kind: 'ready', text: '1.0000 ETH' });
    expect(
      result.current({ ...wallet, address: '0x1111111111111111111111111111111111111111' }),
    ).toEqual({
      kind: 'none',
    });
  });
});

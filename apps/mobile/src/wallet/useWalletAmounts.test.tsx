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

  it('shows a vault from its cached read, with the same four places', async () => {
    const services = testServices();
    const safe = '0x4Ec9F2a3B1c5D6e7F8091a2B3c4D5e6F70819203';
    services.persona.set((data) => ({
      ...data,
      balances: {
        ...data.balances,
        [balanceKey(11155111, safe)]: {
          chainId: 11155111,
          account: safe,
          native: 25n * 10n ** 16n,
          nativeAgreement: 'single',
          tokens: [],
          blockNumber: 0n,
          atMs: services.nowMs(),
        },
      },
    }));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WalletProvider services={services}>{children}</WalletProvider>
    );
    const { result } = await renderHook(() => useWalletAmounts(), { wrapper });
    const entry = {
      kind: 'vault' as const,
      vault: { chainId: 11155111, safe: safe as `0x${string}` },
      name: 'My vault',
      delay: '24h' as const,
      state: 'ready' as const,
      owner: null,
    };
    expect(result.current(entry)).toEqual({ kind: 'ready', text: '0.2500 ETH' });
    expect(result.current({ ...entry, vault: { ...entry.vault, chainId: 1 } })).toEqual({
      kind: 'none',
    });
  });
});

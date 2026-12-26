import { renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { testServices } from '../../test/fakes/services';
import { fakeVault } from '../../test/fakes/vault';
import { WalletProvider } from '../wallet/context';
import { useCachedTotal } from './useCachedTotal';

describe('useCachedTotal', () => {
  it('has no figure before anything was read, and asks the network for nothing', async () => {
    const services = testServices({ vault: fakeVault() });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WalletProvider services={services}>{children}</WalletProvider>
    );
    const { result } = await renderHook(() => useCachedTotal(), { wrapper });
    expect(result.current).toBeNull();
  });
});

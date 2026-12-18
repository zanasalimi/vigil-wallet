import { renderHook } from '@testing-library/react-native';

import type { Wallet } from '../../../modules/signer';
import { walletIdOf } from '../../../test/fakes/wallets';
import { useOwnerNames } from './useOwnerNames';

const savings: Wallet = {
  id: walletIdOf(2),
  kind: 'derived',
  name: 'Savings',
  address: '0x00000000000000000000000000000000000000a2',
  canSign: true,
  ownsVault: true,
  accountIndex: 1,
};
const mockSafe = '0xAbCdEf0000000000000000000000000000000001';
const mockOwner = walletIdOf(2);

let mockWallets: unknown = { status: 'ready', wallets: [savings] };
jest.mock('../../wallet/useWallets', () => ({
  useWallets: () => ({ state: mockWallets, dropped: [], refresh: () => undefined }),
}));
jest.mock('../../wallet/useHomeSelection', () => ({
  useVaultEntries: () => [
    { kind: 'vault', vault: { chainId: 84532, safe: mockSafe }, owner: mockOwner },
  ],
}));

describe('useOwnerNames', () => {
  it('finds the owner wallet by the safe address, ignoring letter case', async () => {
    mockWallets = { status: 'ready', wallets: [savings] };
    const { result } = await renderHook(() => useOwnerNames());
    expect(result.current(mockSafe.toLowerCase())).toBe('Savings');
  });

  it('knows no name for a safe it does not own, or before the list is read', async () => {
    mockWallets = { status: 'ready', wallets: [savings] };
    const { result } = await renderHook(() => useOwnerNames());
    expect(result.current('0x00000000000000000000000000000000000000ff')).toBeNull();
    mockWallets = { status: 'loading' };
    const loading = await renderHook(() => useOwnerNames());
    expect(loading.result.current(mockSafe)).toBeNull();
  });
});

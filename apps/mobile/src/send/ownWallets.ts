import type { Wallet } from '../../modules/signer';
import type { WalletAccount } from '../wallet/services';
import type { WalletsState } from '../wallet/useWallets';
import type { OwnWallet } from './recipient';

/**
 * Every wallet on this phone, for the recipient check: the sender is told apart from the others, and a
 * watched address is named as such. Before the list is read, the sending account alone is known.
 */
export function ownWalletsOf(
  state: WalletsState,
  sender: WalletAccount,
  vaults: readonly { name: string; vault: { chainId: number; safe: string } }[] = [],
): readonly OwnWallet[] {
  const listed: readonly Wallet[] =
    state.status === 'ready' ? state.wallets : state.status === 'unreadable' ? [state.first] : [];
  const others = listed
    .filter((wallet) => wallet.id !== sender.walletId)
    .map((wallet): OwnWallet => ({
      name: wallet.name,
      address: wallet.address,
      role: wallet.kind === 'watch' ? 'watch' : 'other',
    }));
  const owned = vaults.map(({ name, vault }): OwnWallet => ({
    name,
    address: vault.safe,
    role: 'vault',
    chainId: vault.chainId,
  }));
  return [{ name: sender.name, address: sender.address, role: 'sender' }, ...others, ...owned];
}

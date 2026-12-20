import type { Wallet } from '../../modules/signer';
import type { WalletChipProps } from '../components/WalletChip';

/** What the wallet chip needs from a wallet, or null when no wallet is known yet. */
export function chipOf(wallet: Wallet | null): WalletChipProps | null {
  return wallet === null ? null : { name: wallet.name, address: wallet.address, kind: wallet.kind };
}

/** The chip for a screen's account: the wallet when it is known, else the account's own name and address. */
export function chipFor(
  account: { name: string; address: string },
  wallet: Wallet | null,
): WalletChipProps {
  return chipOf(wallet) ?? { name: account.name, address: account.address, kind: 'derived' };
}

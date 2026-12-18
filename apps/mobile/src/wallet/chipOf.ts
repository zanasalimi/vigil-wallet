import type { Wallet } from '../../modules/signer';
import type { WalletChipProps } from '../components/WalletChip';

/** What the wallet chip needs from a wallet, or null when no wallet is known yet. */
export function chipOf(wallet: Wallet | null): WalletChipProps | null {
  return wallet === null ? null : { name: wallet.name, address: wallet.address, kind: wallet.kind };
}

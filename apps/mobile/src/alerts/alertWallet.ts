import { isAddressEqual } from 'viem';

import type { PersonaData } from '../store/persona';
import type { WalletAccount } from '../wallet/services';
import type { Alert } from './types';

/**
 * The wallet an alert is about. A spender alert belongs to the wallet that approved the contract: its
 * own id, or for a record made before ids were stored the one wallet whose stored approvals name the
 * spender. When that is not one wallet, there is none, and the screen offers no Revoke instead of
 * guessing. Vault alerts are not about a wallet.
 */
export function walletOfAlert(
  alert: Alert,
  accounts: readonly WalletAccount[],
  persona: PersonaData,
): WalletAccount | null {
  if (alert.role !== 'spender') return null;
  if (alert.walletId !== undefined) {
    return accounts.find((account) => account.walletId === alert.walletId) ?? null;
  }
  const holders = new Set<WalletAccount>();
  for (const snapshot of Object.values(persona.approvals)) {
    if (snapshot.chainId !== alert.chainId) continue;
    if (!snapshot.records.some((record) => isAddressEqual(record.spender, alert.address))) continue;
    const owner = accounts.find((account) => isAddressEqual(account.address, snapshot.account));
    if (owner !== undefined) holders.add(owner);
  }
  const [only] = [...holders];
  return holders.size === 1 && only !== undefined ? only : null;
}

import { alertsCopy } from '../copy/alerts';
import { formatTokenList } from '../money/amount';
import type { VaultsSnapshot } from '../vaultbook/types';
import type { Alert } from './types';

const hour = 3600;

/**
 * "2 ETH unlocks in 31 hours" for a queued withdrawal, from the vault queue the Vault tab reads.
 * It is null when the item is not in that snapshot, and the card then keeps its plain words.
 */
export function queuedWithdrawalBody(
  alert: Pick<Alert, 'chainId' | 'address' | 'nonce'>,
  snapshot: VaultsSnapshot | null,
  nowSeconds: number,
): string | null {
  if (snapshot === null) return null;
  for (const vault of [...snapshot.owned, ...snapshot.guarded]) {
    if (
      vault.key.chainId !== BigInt(alert.chainId) ||
      vault.key.safe.toLowerCase() !== alert.address.toLowerCase()
    ) {
      continue;
    }
    const item = vault.queue.find((entry) => entry.nonce.toString() === alert.nonce);
    if (item === undefined) continue;
    const amount = `${formatTokenList(item.value, snapshot.network.decimals)} ${snapshot.network.symbol}`;
    const left = item.readyAt - nowSeconds;
    return left <= 0
      ? alertsCopy.vault.queuedReady(amount)
      : alertsCopy.vault.queuedWhen(amount, Math.floor(left / hour));
  }
  return null;
}

/** "Savings on Base Sepolia": which vault a repeated alert is about, so cards of one kind differ. */
export function vaultPlace(
  alert: Pick<Alert, 'chainId' | 'address'>,
  snapshot: VaultsSnapshot | null,
): string | null {
  if (snapshot === null) return null;
  const found = [...snapshot.owned, ...snapshot.guarded].find(
    (vault) =>
      vault.key.chainId === BigInt(alert.chainId) &&
      vault.key.safe.toLowerCase() === alert.address.toLowerCase(),
  );
  return found === undefined ? null : alertsCopy.vault.place(found.name, snapshot.network.name);
}

import type { Address } from 'viem';

import type { BalanceSnapshot } from '../balances/types';
import { balanceKey, type PersonaData } from '../store/persona';
import type { VaultSummary } from '../vaultbook/types';

const msPerSecond = 1000;

/** What a vault's last read says it holds, in the shape the balance cache keeps for a wallet. */
export function vaultSnapshotOf(vault: VaultSummary): BalanceSnapshot | null {
  if (vault.balance === null || vault.readAt === null) return null;
  return {
    chainId: Number(vault.key.chainId),
    account: vault.key.safe as Address,
    native: vault.balance,
    nativeAgreement: 'single',
    tokens: [],
    // The vault read does not report a block; the cache only needs it to order two reads of one account.
    blockNumber: 0n,
    atMs: vault.readAt * msPerSecond,
  };
}

/**
 * Keeps the last read of every owned vault, so the wallet menu can show a total without asking the
 * network. Returns the same object when nothing is newer, so a store write is skipped.
 */
export function cacheVaultBalances(data: PersonaData, owned: readonly VaultSummary[]): PersonaData {
  let balances = data.balances;
  for (const vault of owned) {
    const snapshot = vaultSnapshotOf(vault);
    if (snapshot === null) continue;
    const key = balanceKey(snapshot.chainId, snapshot.account);
    const known = balances[key];
    if (known !== undefined && known.atMs >= snapshot.atMs && known.native === snapshot.native) {
      continue;
    }
    if (known !== undefined && known.atMs > snapshot.atMs) continue;
    balances = { ...balances, [key]: snapshot };
  }
  return balances === data.balances ? data : { ...data, balances };
}

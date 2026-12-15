import { getAddress } from 'viem';

import type { Vault } from '../vault/vault';
import { vaultSlots, type VaultSlot } from '../vaults/padding';
import type { WatchedVault } from './types';

/**
 * The vault slots one read cycle covers, as the signer's book plans them: every vault this persona holds
 * or guards, padded to the same count for everyone. If the plan cannot be read, the fixed slot count stands in so
 * the cycle still runs.
 */
export async function bookSlots(
  vault: Pick<Vault, 'bookSlotPlan'>,
  real: readonly WatchedVault[],
  chainId: number,
): Promise<readonly VaultSlot[]> {
  try {
    const plan = await vault.bookSlotPlan(String(chainId));
    if (plan.status === 'ok') {
      return plan.slots.map((slot) => ({
        vault: {
          chainId: Number(slot.chainId),
          safe: getAddress(slot.safe),
          delay: getAddress(slot.delay),
        },
        real: slot.real,
      }));
    }
  } catch {
    // The fallback below keeps the cycle running.
  }
  return vaultSlots(real, chainId);
}

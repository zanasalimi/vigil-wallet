
import type { WatchedVault } from '../alerts/types';
import { vaultReadSlots } from './types';

/**
 * TEMPORARY test fixture: stand-in addresses until the core exports the real, pinned pad vaults.
 * Nothing at these addresses exists. Replace the body of `padVaults` with the core's list; no
 * caller changes.
 */
const temporaryPadVaults = (chainId: number): readonly WatchedVault[] =>
  [1, 2, 3, 4].map((index) => ({
    chainId,
    safe: `0x${index.toString(16).padStart(40, '1')}`,
    delay: `0x${index.toString(16).padStart(40, '2')}`,
  }));

/** The pad vaults of one vault chain, one for every vault slot. Public, inert and the same for everyone. */
export function padVaults(chainId: number): readonly WatchedVault[] {
  return temporaryPadVaults(chainId);
}

export interface VaultSlot {
  vault: WatchedVault;
  /** False for a pad vault: its answers are thrown away once they arrive. */
  real: boolean;
}

/**
 * `vaultReadSlots` slots in every persona, more only if it somehow holds more vaults, which the core
 * refuses to create: the real vaults first, a pad vault for each
 * one that is missing. Whatever reads or registers vaults goes through the slots, so what a
 * persona sends does not depend on how many vaults it holds.
 */
export function vaultSlots(real: readonly WatchedVault[], chainId: number): readonly VaultSlot[] {
  const own: VaultSlot[] = real.map((vault) => ({ vault, real: true }));
  const pads = padVaults(chainId)
    .slice(0, Math.max(0, vaultReadSlots - own.length))
    .map((vault) => ({ vault, real: false }));
  return [...own, ...pads];
}

/** A fresh random number in [0, 1) from the system's secure source. */
export function secureRandom(): number {
  const words = crypto.getRandomValues(new Uint32Array(2));
  return ((words[0] ?? 0) * 2 ** 21 + ((words[1] ?? 0) >>> 11)) / 2 ** 53;
}

/** The slots in a random order for this run, so position tells nothing about which is real. */
export function shuffled<T>(items: readonly T[], random: () => number = secureRandom): T[] {
  const order = [...items];
  for (let at = order.length - 1; at > 0; at -= 1) {
    const other = Math.floor(random() * (at + 1));
    const held = order[at];
    const swap = order[other];
    if (held !== undefined && swap !== undefined) {
      order[at] = swap;
      order[other] = held;
    }
  }
  return order;
}

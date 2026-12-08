import type { CooldownHours } from '../vaults/types';

/**
 * The waiting time the owner picked on the vault screen, passed to the pairing screen in memory.
 * A link or route parameter cannot carry it: `vigil://pair?hours=24` would otherwise start a
 * pairing for a shorter delay without the owner ever choosing one.
 */
export interface CooldownHandoff {
  put(hours: CooldownHours): void;
  /** The pending choice, left in place so a second render of the same screen sees it. */
  peek(): CooldownHours | null;
  clear(): void;
}

export function createCooldownHandoff(): CooldownHandoff {
  let pending: CooldownHours | null = null;
  return {
    put(hours) {
      pending = hours;
    },
    peek() {
      return pending;
    },
    clear() {
      pending = null;
    },
  };
}

export const cooldownHandoff = createCooldownHandoff();

import type { Store } from '../store/store';
import type { NotificationsPort } from './port';
import type { VaultWatchInput, WriteResult } from './registration';

const dayMs = 86_400_000;
// The server keeps a token for 60 days and a vault entry for 30, so renewing between 20 and 30
// days out is early enough, and the random spread keeps installs from renewing together.
const earliestDays = 20;
const spreadDays = 10;

export function nextRenewalMs(nowMs: number, random: () => number): number {
  return nowMs + earliestDays * dayMs + Math.floor(random() * spreadDays * dayMs);
}

export interface PushSchedule {
  /** When the token is next re-registered, or null before the first success. */
  nextAtMs: number | null;
}

export type EnsureResult = 'registered' | 'not-due' | 'no-permission' | 'failed';

export interface PushRegistrar {
  /** Registers the token when permission is granted and the renewal is due. */
  ensure(): Promise<EnsureResult>;
}

export function createPushRegistrar(deps: {
  port: NotificationsPort;
  register: (input: { token: string; platform: 'android' | 'ios' }) => Promise<WriteResult>;
  schedule: Store<PushSchedule>;
  nowMs: () => number;
  random: () => number;
}): PushRegistrar {
  return {
    async ensure() {
      if ((await deps.port.permission()) !== 'granted') return 'no-permission';
      const due = deps.schedule.get().nextAtMs;
      if (due !== null && deps.nowMs() < due) return 'not-due';
      const token = await deps.port.token().catch(() => null);
      if (token === null) return 'failed';
      const result = await deps.register({ token, platform: deps.port.platform });
      if (!result.ok) return 'failed';
      deps.schedule.set({ nextAtMs: nextRenewalMs(deps.nowMs(), deps.random) });
      return 'registered';
    },
  };
}

export interface VaultWatchState {
  /** `chain id | safe`, lower case. */
  key: string;
  nextAtMs: number;
}

export const watchKey = (vault: Pick<VaultWatchInput, 'chainId' | 'safe'>): string =>
  `${String(vault.chainId)}|${vault.safe.toLowerCase()}`;

/**
 * Registers each of this persona's vaults that is new or due for renewal and returns the new
 * schedule. A vault whose request failed is left out, so the next run tries it again.
 */
export async function renewVaultWatches(input: {
  vaults: readonly VaultWatchInput[];
  watches: readonly VaultWatchState[];
  watch: (vault: VaultWatchInput) => Promise<WriteResult>;
  nowMs: number;
  random: () => number;
}): Promise<VaultWatchState[]> {
  const next: VaultWatchState[] = [];
  for (const vault of input.vaults) {
    const key = watchKey(vault);
    const known = input.watches.find((entry) => entry.key === key);
    if (known !== undefined && known.nextAtMs > input.nowMs) {
      next.push(known);
      continue;
    }
    const result = await input.watch(vault);
    if (result.ok) next.push({ key, nextAtMs: nextRenewalMs(input.nowMs, input.random) });
  }
  return next;
}

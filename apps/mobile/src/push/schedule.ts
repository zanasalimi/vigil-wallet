import type { VaultWatchState } from '../alerts/types';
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

// A token fetch or a registration can fail for a moment: the push service is busy, or the
// server asks for more proof of work. Without a retry the phone would go without wakes until
// the app is next opened, so it tries again soon and backs off while the failure lasts.
const firstRetryMs = 60_000;
const longestRetryMs = 30 * 60_000;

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
  let failures = 0;
  let retryAtMs = 0;
  const failed = (): EnsureResult => {
    retryAtMs = deps.nowMs() + Math.min(firstRetryMs * 2 ** failures, longestRetryMs);
    failures += 1;
    return 'failed';
  };
  return {
    async ensure() {
      if ((await deps.port.permission()) !== 'granted') return 'no-permission';
      const due = deps.schedule.get().nextAtMs;
      if (due !== null && deps.nowMs() < due) return 'not-due';
      if (deps.nowMs() < retryAtMs) return 'not-due';
      const token = await deps.port.token().catch(() => null);
      if (token === null) return failed();
      const result = await deps.register({ token, platform: deps.port.platform });
      if (!result.ok) return failed();
      failures = 0;
      retryAtMs = 0;
      deps.schedule.set({ nextAtMs: nextRenewalMs(deps.nowMs(), deps.random) });
      return 'registered';
    },
  };
}

export const watchKey = (vault: Pick<VaultWatchInput, 'chainId' | 'safe'>): string =>
  `${String(vault.chainId)}|${vault.safe.toLowerCase()}`;

/**
 * Registers each vault that is new or due for renewal and returns the new list. A vault whose
 * request failed stays in it, marked and due at once, so the next run tries again and the
 * status line can say the server may not be watching it.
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
    if (known !== undefined && known.failed !== true && known.nextAtMs > input.nowMs) {
      next.push(known);
      continue;
    }
    const base = { key };
    const result = await input.watch({
      chainId: vault.chainId,
      safe: vault.safe,
      delay: vault.delay,
    });
    if (result.ok) {
      next.push({
        ...base,
        nextAtMs: nextRenewalMs(input.nowMs, input.random),
        registeredAtMs: input.nowMs,
      });
    } else {
      next.push({
        ...base,
        nextAtMs: input.nowMs,
        ...(known?.registeredAtMs === undefined ? {} : { registeredAtMs: known.registeredAtMs }),
        failed: true,
      });
    }
  }
  // The caller may hand the vaults over in a random order; the stored list stays in one order.
  return next.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

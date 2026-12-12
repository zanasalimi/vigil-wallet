import { isAddressEqual, keccak256, toHex } from 'viem';

import type { PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import type { FilterPort } from './installNative';
import { watchViewOf } from './persona';
import type { ChainAddress, WatchedVault } from './types';

/**
 * What the persona wants a wake for: contracts it approved or sent to, tokens it holds and the
 * Safes of its vaults. Vaults come last because the core keeps the newest entries when they do
 * not all fit, and a queued withdrawal is the alert the user can least afford to lose. The
 * filter hashes every entry with a per-install salt, so a Safe in it reads like any spender.
 */
export function filterEntriesOf(
  persona: PersonaData,
  vaults: readonly WatchedVault[],
): readonly ChainAddress[] {
  const view = watchViewOf(persona, []);
  const safes = vaults.map((vault) => ({ chainId: vault.chainId, address: vault.safe }));
  return [...view.spenders, ...view.tokens, ...safes].filter(
    (entry, at, all) =>
      all.findIndex(
        (other) => other.chainId === entry.chainId && isAddressEqual(other.address, entry.address),
      ) === at,
  );
}

// The set, not the order or the case, decides whether the filter has to move.
function keyOf(entries: readonly ChainAddress[]): string {
  const lines = entries.map((entry) => `${String(entry.chainId)}:${entry.address.toLowerCase()}`);
  return keccak256(toHex(lines.sort().join(',')));
}

export interface FilterSyncDeps {
  persona: Store<PersonaData>;
  /** The vaults this persona owns, from its own store. */
  vaults: () => readonly WatchedVault[];
  /** Null in a build without the native signer; the filter then stays as setup made it. */
  port: FilterPort | null;
}

const running = new WeakMap<Store<PersonaData>, Promise<void>>();

async function run(deps: FilterSyncDeps & { port: FilterPort }): Promise<void> {
  const before = deps.persona.get();
  const entries = filterEntriesOf(before, deps.vaults());
  const key = keyOf(entries);
  if (key === before.filterKey) return;
  try {
    await deps.port.update(entries);
    deps.persona.set((data) => ({ ...data, filterKey: key }));
  } catch {
    // The signer is locked or busy: the next refresh asks again, and the old filter still
    // wakes for everything the persona watched before.
  }
}

/**
 * Moves this persona's share of the install's union filter when its watched set changed. The
 * same call runs in either persona, empty or not, so the filter and the traffic look alike.
 * Never throws.
 */
export function syncFilter(deps: FilterSyncDeps): Promise<void> {
  const { port } = deps;
  if (port === null) return Promise.resolve();
  const existing = running.get(deps.persona);
  if (existing !== undefined) return existing;
  const task = run({ ...deps, port }).finally(() => {
    running.delete(deps.persona);
  });
  running.set(deps.persona, task);
  return task;
}

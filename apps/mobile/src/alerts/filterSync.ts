import { isAddressEqual, keccak256, toHex } from 'viem';

import type { PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import type { FilterPort } from './installNative';
import { watchViewOf } from './persona';
import type { ChainAddress } from './types';

/**
 * What the persona wants a wake for: contracts it approved or sent to and tokens it holds. Vaults
 * are left out on purpose, because every vault flag wakes every install and a vault address in a
 * filter readable at rest would say who owns one.
 */
export function filterEntriesOf(persona: PersonaData): readonly ChainAddress[] {
  const view = watchViewOf(persona, []);
  return [...view.spenders, ...view.tokens].filter(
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
  /** Null in a build without the native signer; the filter then stays as setup made it. */
  port: FilterPort | null;
}

const running = new WeakMap<Store<PersonaData>, Promise<void>>();

async function run(deps: FilterSyncDeps & { port: FilterPort }): Promise<void> {
  const before = deps.persona.get();
  const entries = filterEntriesOf(before);
  const key = keyOf(entries);
  if (key === before.filterKey) return;
  try {
    const inserts = await deps.port.update(before.filterInserts, entries);
    deps.persona.set((data) => ({ ...data, filterInserts: inserts, filterKey: key }));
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

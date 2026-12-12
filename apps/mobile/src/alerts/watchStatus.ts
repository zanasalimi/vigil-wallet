import type { VaultWatchInput } from '../push/registration';
import { watchKey } from '../push/schedule';
import type { VaultWatchState } from './types';

const dayMs = 86_400_000;
// The server drops a vault from its watch set 30 days after it last accepted it.
const lifetimeMs = 30 * dayMs;

export type WatchStatus =
  /** `ageDays` is null for a registration saved before the app kept when it was made. */
  { kind: 'active'; ageDays: number | null } | { kind: 'inactive' };

/**
 * Whether the server is watching this install's vaults, for the status line. A vault whose
 * registration failed, or is 30 days old, is not being watched. Before the first attempt there
 * is nothing to say, so the line stays out of the way. The worst vault speaks for all.
 */
export function watchStatus(
  vaults: readonly VaultWatchInput[],
  watches: readonly VaultWatchState[],
  nowMs: number,
): WatchStatus | null {
  let oldest: number | null = null;
  let known = false;
  for (const vault of vaults) {
    const entry = watches.find((candidate) => candidate.key === watchKey(vault));
    if (entry === undefined) continue;
    if (entry.failed === true) return { kind: 'inactive' };
    known = true;
    if (entry.registeredAtMs === undefined) continue;
    const age = nowMs - entry.registeredAtMs;
    if (age >= lifetimeMs) return { kind: 'inactive' };
    oldest = Math.max(oldest ?? 0, Math.max(0, age));
  }
  if (!known) return null;
  return { kind: 'active', ageDays: oldest === null ? null : Math.floor(oldest / dayMs) };
}

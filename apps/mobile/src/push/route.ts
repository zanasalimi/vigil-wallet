import type { Alert } from '../alerts/types';

export type TapRoute = '/alerts' | `/vault/${string}` | `/guarding/${string}`;

export interface TapVault {
  id: string;
  role: 'owner' | 'guardian';
  safe: string;
}

/**
 * Where a tapped wake leads. The push carries nothing, so the target is found only here, after
 * unlock, from this persona's own newest open alert: a vault event opens that vault, anything
 * else (or nothing) opens the alerts list. It is never stored and never leaves the persona.
 */
export function routeForTap(alerts: readonly Alert[], vaults: readonly TapVault[]): TapRoute {
  const newest = alerts
    .filter((alert) => alert.state === 'open')
    .reduce<Alert | null>(
      (best, alert) => (best === null || alert.lastSeenMs > best.lastSeenMs ? alert : best),
      null,
    );
  if (newest === null || newest.role !== 'vault') return '/alerts';
  const vault = vaults.find((entry) => entry.safe.toLowerCase() === newest.address.toLowerCase());
  if (vault === undefined) return '/alerts';
  return vault.role === 'owner' ? `/vault/${vault.id}` : `/guarding/${vault.id}`;
}

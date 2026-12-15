import type { SentRecord } from '../store/persona';
import { explorerTxUrl } from '../chains/explorer';
import type { Alert } from './types';

/**
 * The block explorer page of the newest revoke this phone sent for the alert's app, or null when
 * there is none or the network has no explorer.
 */
export function revokeLink(
  sent: readonly SentRecord[],
  alert: Pick<Alert, 'chainId' | 'address'>,
): string | null {
  const latest = sent
    .filter(
      (entry) =>
        entry.kind === 'revoke' &&
        entry.chainId === alert.chainId &&
        entry.to.toLowerCase() === alert.address.toLowerCase(),
    )
    .sort((a, b) => b.sentAtMs - a.sentAtMs)[0];
  if (latest === undefined) return null;
  return explorerTxUrl(alert.chainId, latest.hash);
}

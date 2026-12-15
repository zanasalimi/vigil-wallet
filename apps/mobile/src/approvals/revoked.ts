import type { Address } from 'viem';

import type { SentRecord } from '../store/persona';

export interface RevokedItem {
  key: string;
  chainId: number;
  spender: Address;
  symbol: string;
  atMs: number;
}

export const maxRevokedShown = 20;

/** The revokes that went through on chain, newest first, for the list under "Revoked". */
export function revokedItems(sent: readonly SentRecord[]): RevokedItem[] {
  return sent
    .filter((entry) => entry.kind === 'revoke' && entry.status === 'confirmed')
    .sort((a, b) => b.sentAtMs - a.sentAtMs)
    .slice(0, maxRevokedShown)
    .map((entry) => ({
      key: entry.hash,
      chainId: entry.chainId,
      spender: entry.to,
      symbol: entry.symbol,
      atMs: entry.sentAtMs,
    }));
}

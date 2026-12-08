import type { Address } from 'viem';

import type { SupportedChain } from '../chains/chains';
import { readBalance } from '../rpc/crossCheck';
import type { ChainAccess } from '../rpc/access';
import type { ChainReader } from '../rpc/reader';
import type { DiscoveredToken } from '../store/persona';
import { listedTokensFor } from '../tokens/lists';
import type { BalanceSnapshot } from './types';

export type RefreshResult =
  { ok: true; snapshot: BalanceSnapshot } | { ok: false; reason: 'unreachable' };

export interface RefreshInput {
  access: ChainAccess;
  chain: SupportedChain;
  account: Address;
  /** Tokens found through transfer logs that are not on a list. */
  discovered: readonly DiscoveredToken[];
  nowMs: number;
}

async function tokenBalancesFrom(
  readers: readonly ChainReader[],
  account: Address,
  tokens: readonly Address[],
  blockNumber: bigint,
) {
  for (const reader of readers) {
    try {
      return await reader.tokenBalances(account, tokens, blockNumber);
    } catch {
      // The next endpoint gets a turn; failures are already counted by the pool.
    }
  }
  return null;
}

/**
 * Native balance from two sources at one block, then every listed or discovered token at that
 * same block, so the numbers on screen belong to one moment of the chain (attack N4).
 */
export async function refreshBalances(input: RefreshInput): Promise<RefreshResult> {
  const readers = input.access.display(input.chain, 2);
  const [first, second] = readers;
  if (first === undefined) return { ok: false, reason: 'unreachable' };

  const reading = await readBalance([first, second ?? first], input.account);
  if (reading.kind === 'unavailable' || reading.blockNumber === undefined) {
    return { ok: false, reason: 'unreachable' };
  }
  // Reading the same endpoint twice proves nothing, so a lone endpoint is reported as such.
  const agreement = second === undefined || reading.kind === 'single' ? 'single' : reading.kind;

  const addresses = [
    ...listedTokensFor(input.chain.id).map((token) => token.address),
    ...input.discovered
      .filter((token) => token.chainId === input.chain.id)
      .map((token) => token.address),
  ];
  const unique = [
    ...new Map(addresses.map((address) => [address.toLowerCase(), address])).values(),
  ];
  const balances =
    unique.length === 0
      ? []
      : ((await tokenBalancesFrom(readers, input.account, unique, reading.blockNumber)) ?? []);

  const tokens = unique.flatMap((token, at) => {
    const balance = balances[at];
    return balance !== undefined && balance !== null && balance > 0n ? [{ token, balance }] : [];
  });

  return {
    ok: true,
    snapshot: {
      chainId: input.chain.id,
      account: input.account,
      native: reading.value,
      nativeAgreement: agreement,
      tokens,
      blockNumber: reading.blockNumber,
      atMs: input.nowMs,
    },
  };
}

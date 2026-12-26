import { getAddress, isAddress } from 'viem';

import type { Send } from '../api/signedRequest';
import { parseApprovalsPage } from './parse';
import type { ApprovalsPage } from './types';

/** The core accepts a reply computed at most this many blocks behind the newest head. */
const minBlockMargin = 64n;
/**
 * How far past the app's own head a page may claim to reach. The server may be a few blocks ahead
 * of the app's reader; anything further would park the cursor where no scan ever looks again.
 */
const headTolerance = 64n;
// The server may spend up to eight seconds on one page; proof of work and a slow mobile link come
// on top, and a shorter wait gave up on pages the server was about to answer.
const timeoutMs = 20_000;

export interface ApprovalsQuery {
  chainId: number;
  owner: string;
  /** Zero the first time, else the stored `to_block` plus one. */
  fromBlock: bigint;
  /** Newest block from the app's own readers. */
  headBlock: bigint;
}

export type ApprovalsResult =
  | { ok: true; page: ApprovalsPage }
  | { ok: false; reason: 'offline' | 'rate-limited' | 'unavailable' };

/**
 * One page of `POST /v1/approvals`. The owner travels in the body so it never reaches a URL or
 * an access log. A reply that fails verification, or parses to something other than the
 * contract shape, counts as the backend being unavailable for this chain.
 */
export async function requestApprovals(
  send: Send,
  query: ApprovalsQuery,
): Promise<ApprovalsResult> {
  if (!isAddress(query.owner, { strict: false })) return { ok: false, reason: 'unavailable' };
  const minBlock = query.headBlock < minBlockMargin ? 0n : query.headBlock - minBlockMargin;
  const result = await send({
    method: 'POST',
    path: '/v1/approvals',
    body: JSON.stringify({
      chain_id: String(query.chainId),
      owner: getAddress(query.owner),
      from_block: query.fromBlock.toString(),
    }),
    binding: { kind: 'chain', chainId: BigInt(query.chainId), minBlock },
    timeoutMs,
  });
  if (!result.ok) {
    if (result.reason === 'offline' || result.reason === 'rate-limited')
      return { ok: false, reason: result.reason };
    return { ok: false, reason: 'unavailable' };
  }
  const page = parseApprovalsPage(result.body);
  if (page === null || page.toBlock > query.headBlock + headTolerance)
    return { ok: false, reason: 'unavailable' };
  return { ok: true, page };
}

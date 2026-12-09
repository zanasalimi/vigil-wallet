import { getAddress, isAddress } from 'viem';

import type { SigningVerdict } from '../signing/signer';
import { base64, toHex } from './encoding';
import { verdictMinBlockMargin } from './simulate';
import type { Send, SignedFailure } from './signedRequest';

export type RiskRole = 'spender' | 'target' | 'recipient';

export interface RiskQuery {
  chainId: number;
  address: string;
  role: RiskRole;
  /** Newest block from the app's own RPC readers, or null when unknown. */
  headBlock: bigint | null;
}

export type RiskResult =
  { ok: true; verdict: SigningVerdict } | { ok: false; reason: SignedFailure };

const riskTimeoutMs = 4000;

/**
 * Asks the backend what it knows about one address. As with a simulation, the reply is verified
 * here only to tell a working backend from a broken one; the envelope goes on unchanged and the
 * native core verifies it again before it can raise anything on the sheet.
 */
export async function requestRisk(send: Send, query: RiskQuery): Promise<RiskResult> {
  if (!isAddress(query.address, { strict: false })) return { ok: false, reason: 'rejected' };
  // Without a head the floor would be block 0, which accepts a verdict about any past state.
  if (query.headBlock === null) return { ok: false, reason: 'unavailable' };
  const minBlock =
    query.headBlock < verdictMinBlockMargin ? 0n : query.headBlock - verdictMinBlockMargin;
  const result = await send({
    method: 'GET',
    path: `/v1/risk/${String(query.chainId)}/${getAddress(query.address)}`,
    query: `role=${query.role}`,
    binding: { kind: 'chain', chainId: BigInt(query.chainId), minBlock },
    timeoutMs: riskTimeoutMs,
  });
  if (!result.ok) return result;
  return {
    ok: true,
    verdict: {
      envelope: base64(result.envelope),
      requestHash: toHex(result.requestHash),
      minBlock: String(minBlock),
    },
  };
}

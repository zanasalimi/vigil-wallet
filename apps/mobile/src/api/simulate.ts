import { getAddress, isAddress } from 'viem';

import type { SigningVerdict } from '../signing/signer';
import { parseImplementations } from '../signing/implementationList';
import type { ProxyImplementation } from '../signing/implementation';
import { base64, base64Url, fromHex, toHex } from './encoding';
import type { Send, SignedFailure } from './signedRequest';

/** Decoded size limit of `tx` in the contract. */
const maxTransactionBytes = 131_072;
/** Hard timeout from the signing spec; the sheet shows progress copy after 2 seconds. */
const simulationTimeoutMs = 6000;
/** The core accepts a verdict from a block at most this far behind the newest head. */
export const verdictMinBlockMargin = 64n;

export interface VerdictInput {
  chainId: number;
  /** The signer's address: the verdict only counts if it names this sender. */
  from: string;
  /** The unsigned EIP-2718 transaction, the same bytes the native sheet is drawn from. */
  unsignedTransaction: string;
  /** Newest block from the app's own RPC readers, or null when unknown. */
  headBlock: bigint | null;
}

export type VerdictResult =
  | {
      ok: true;
      verdict: SigningVerdict;
      /** The proxies the simulation loaded, to read again just before broadcast. */
      implementations: ProxyImplementation[];
    }
  | { ok: false; reason: SignedFailure };

/**
 * Asks the backend to simulate one transaction. The reply is verified here against the
 * pinned key and the chain, but only to tell a working backend from a broken one: the
 * envelope is handed on unchanged and the native core verifies it again, against the
 * digest and the signer, before any of it can affect an outcome.
 */
export async function requestVerdict(send: Send, input: VerdictInput): Promise<VerdictResult> {
  const bytes = fromHex(input.unsignedTransaction.replace(/^0x/, ''));
  if (bytes === null || bytes.length > maxTransactionBytes || !isAddress(input.from)) {
    return { ok: false, reason: 'rejected' };
  }
  // Without a head the floor would be block 0, which accepts a verdict about any past state.
  if (input.headBlock === null) return { ok: false, reason: 'unavailable' };
  const minBlock =
    input.headBlock < verdictMinBlockMargin ? 0n : input.headBlock - verdictMinBlockMargin;

  const result = await send({
    method: 'POST',
    path: '/v1/simulate',
    body: JSON.stringify({
      chain_id: String(input.chainId),
      from: getAddress(input.from),
      tx: base64Url(bytes),
    }),
    binding: { kind: 'chain', chainId: BigInt(input.chainId), minBlock },
    timeoutMs: simulationTimeoutMs,
  });
  if (!result.ok) return result;
  return {
    ok: true,
    verdict: {
      envelope: base64(result.envelope),
      requestHash: toHex(result.requestHash),
      minBlock: String(minBlock),
    },
    implementations: parseImplementations(result.body),
  };
}

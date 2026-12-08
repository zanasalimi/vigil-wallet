import type { Address, Hex } from 'viem';

import type { VerdictInput, VerdictResult } from '../api/simulate';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { readBalance } from '../rpc/crossCheck';
import { broadcastTransaction, type BroadcastFailure } from '../send/broadcast';
import { prepareCall } from '../send/prepare';
import type { SignerRef, TransactionSigner } from '../signing/signer';
import { recordSend, type PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import type { RevokeBuilder } from './coreRevoke';
import type { ApprovalRecord } from './types';

export interface RevokeDeps {
  access: ChainAccess;
  signer: TransactionSigner;
  builder: RevokeBuilder;
  persona: Store<PersonaData>;
  nowMs: () => number;
  /** Asks the backend to simulate the revoke. Its absence only means the core holds the sheet. */
  verdict?: (query: VerdictInput) => Promise<VerdictResult>;
}

export interface RevokeInput {
  chain: SupportedChain;
  from: Address;
  signer: SignerRef;
  record: ApprovalRecord;
  /** The token's symbol, kept so the history can say what was revoked. */
  symbol: string;
}

export type RevokeResult =
  | { kind: 'sent'; hash: Hex }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' }
  /** The chain could not be read well enough to build the transaction. */
  | { kind: 'unreachable' }
  /** The native balance cannot pay the fee cap; `shortfall` is the exact missing wei. */
  | { kind: 'short-of-fee'; shortfall: bigint }
  | { kind: 'broadcast-failed'; reason: BroadcastFailure };

/**
 * Builds a revoke from the chain up and hands it to the native sheet. The calldata comes only
 * from the core; this function adds the nonce, a high-priority fee and the optional simulation
 * verdict, and broadcasts only what the sheet returns signed.
 */
export async function executeRevoke(deps: RevokeDeps, input: RevokeInput): Promise<RevokeResult> {
  const call = deps.builder.build(input.record);
  if (call === null) return { kind: 'unavailable' };
  const pair = deps.access.signingPair(input.chain);
  if (pair === null) return { kind: 'unreachable' };

  const prepared = await prepareCall(deps.access, {
    chain: input.chain,
    from: input.from,
    call: { to: call.to, value: 0n, data: call.data },
    nativeToPlainAddress: false,
    assets: [],
    cautions: [],
    priority: 'high',
  });
  if (!prepared.ok) return { kind: 'unreachable' };

  const balance = await readBalance(pair, input.from);
  if (balance.kind === 'unavailable' || balance.kind === 'single') return { kind: 'unreachable' };
  if (balance.value < prepared.prepared.maxTotalFee) {
    return { kind: 'short-of-fee', shortfall: prepared.prepared.maxTotalFee - balance.value };
  }

  // A missing verdict is not an error: the core then asks the user for a hold instead.
  const verdict = await deps
    .verdict?.({
      chainId: input.chain.id,
      from: input.from,
      unsignedTransaction: prepared.prepared.unsignedTransaction,
      headBlock: prepared.prepared.headBlock ?? null,
    })
    .catch(() => null);
  const outcome = await deps.signer.requestSignature({
    ...prepared.prepared.request,
    signer: input.signer,
    verdicts: verdict?.ok === true ? [verdict.verdict] : [],
  });
  if (outcome.kind !== 'signed') return outcome;

  const sent = await broadcastTransaction(deps.access, input.chain, outcome.rawTransaction);
  if (!sent.ok) return { kind: 'broadcast-failed', reason: sent.reason };

  // Kept with its signed bytes so Speed up can replace it in the same nonce slot.
  const fees = prepared.prepared;
  deps.persona.set((data) =>
    recordSend(data, {
      hash: sent.hash,
      chainId: input.chain.id,
      from: input.from,
      to: input.record.spender,
      recipientName: null,
      token: input.record.token,
      amount: 0n,
      symbol: input.symbol,
      decimals: 0,
      nonce: fees.nonce,
      rawTransaction: outcome.rawTransaction,
      sentAtMs: deps.nowMs(),
      kind: 'revoke',
      replaces: null,
      status: 'pending',
      feePaid: null,
      maxFeePerGas: fees.maxFeePerGas,
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
      gasLimit: fees.gasLimit,
      l1FeeBuffer: fees.l1FeeBuffer,
    }),
  );
  return { kind: 'sent', hash: sent.hash };
}

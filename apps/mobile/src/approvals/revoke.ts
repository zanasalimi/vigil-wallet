import type { Address, Hex } from 'viem';

import type { VerdictInput, VerdictResult } from '../api/simulate';
import type { SupportedChain } from '../chains/chains';
import type { ChainAccess } from '../rpc/access';
import { settled, timerSleep, type Sleep } from '../rpc/settled';
import { broadcastTransaction, type BroadcastFailure } from '../send/broadcast';
import { prepareCallSettled, readSendBalance } from '../send/prepare';
import {
  transactionRiskVerdicts,
  type RiskLookup,
  type SubjectLookup,
} from '../signing/riskVerdicts';
import type { WalletId, TransactionSigner } from '../signing/signer';
import { recordSend, type PersonaData } from '../store/persona';
import type { Store } from '../store/store';
import type { RevokeBuilder, RevokeCallData } from './coreRevoke';
import { readPermit2Nonce } from './permitNonce';
import type { ApprovalRecord } from './types';

export interface RevokeDeps {
  access: ChainAccess;
  signer: TransactionSigner;
  builder: RevokeBuilder;
  persona: Store<PersonaData>;
  nowMs: () => number;
  /** Asks the backend to simulate the revoke. Its absence only means the core holds the sheet. */
  verdict?: (query: VerdictInput) => Promise<VerdictResult>;
  risk?: RiskLookup;
  riskSubjects?: SubjectLookup;
  /** Pause before reading again; a real timer unless a test replaces it. */
  sleep?: Sleep;
}

export interface RevokeInput {
  chain: SupportedChain;
  from: Address;
  walletId: WalletId;
  record: ApprovalRecord;
  /** The token's symbol, kept so the history can say what was revoked. */
  symbol: string;
}

export type RevokeResult =
  /**
   * `permits` is only there for a Permit2 grant: whether the permits already signed for it were
   * ended too. A revoke alone leaves them usable, so `not-cancelled` is something to tell the user.
   */
  | { kind: 'sent'; hash: Hex; permits?: 'cancelled' | 'not-cancelled' }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' }
  /** The chain could not be read well enough to build the transaction. */
  | { kind: 'unreachable' }
  | { kind: 'sources-disagree' }
  /** The native balance cannot pay the fee cap; `shortfall` is the exact missing wei. */
  | { kind: 'short-of-fee'; shortfall: bigint }
  | { kind: 'broadcast-failed'; reason: BroadcastFailure };

/**
 * Builds one call from the chain up and hands it to the native sheet. The calldata comes only
 * from the core; this function adds the nonce, a high-priority fee and the optional simulation
 * verdict, and broadcasts only what the sheet returns signed.
 */
export async function sendCall(
  deps: RevokeDeps,
  input: Omit<RevokeInput, 'record'>,
  call: RevokeCallData,
  target: { spender: Address; token: Address },
  /** Replaces the revoke record, for a call that is not a revoke. It gets the sent hash and fees. */
  recordSent?: (hash: Hex, fees: { nonce: number }) => void,
): Promise<RevokeResult> {
  const pair = deps.access.signingPair(input.chain);
  if (pair === null) return { kind: 'unreachable' };

  const prepared = await prepareCallSettled(
    deps.access,
    {
      chain: input.chain,
      from: input.from,
      call: { to: call.to, value: 0n, data: call.data },
      nativeToPlainAddress: false,
      assets: [],
      cautions: [],
      priority: 'high',
    },
    deps.sleep,
  );
  if (!prepared.ok) {
    const disagree = prepared.reason.kind === 'sources-disagree';
    return { kind: disagree ? 'sources-disagree' : 'unreachable' };
  }

  const balance = await readSendBalance(pair, input.from, deps.sleep);
  if (balance === null) return { kind: 'unreachable' };
  if (balance < prepared.prepared.maxTotalFee) {
    return { kind: 'short-of-fee', shortfall: prepared.prepared.maxTotalFee - balance };
  }

  // A missing verdict is not an error: the core then asks the user for a hold instead.
  const query = {
    chainId: input.chain.id,
    from: input.from,
    unsignedTransaction: prepared.prepared.unsignedTransaction,
    headBlock: prepared.prepared.headBlock ?? null,
  };
  const [verdict, riskVerdicts] = await Promise.all([
    deps.verdict?.(query).catch(() => null),
    transactionRiskVerdicts(deps, query),
  ]);
  const outcome = await deps.signer.requestSignature({
    ...prepared.prepared.request,
    walletId: input.walletId,
    verdicts: [...(verdict?.ok === true ? [verdict.verdict] : []), ...riskVerdicts],
  });
  if (outcome.kind !== 'signed') return outcome;

  const sent = await broadcastTransaction(deps.access, input.chain, outcome.rawTransaction);
  if (!sent.ok) return { kind: 'broadcast-failed', reason: sent.reason };

  // Kept with its signed bytes so Speed up can replace it in the same nonce slot.
  const fees = prepared.prepared;
  if (recordSent !== undefined) {
    recordSent(sent.hash, { nonce: fees.nonce });
    return { kind: 'sent', hash: sent.hash };
  }
  deps.persona.set((data) =>
    recordSend(data, {
      hash: sent.hash,
      chainId: input.chain.id,
      from: input.from,
      to: target.spender,
      recipientName: null,
      token: target.token,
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

/**
 * Revokes one grant. A Permit2 grant is a revoke followed by a second call: zeroing the
 * allowance leaves every permit the owner signed and nobody used yet valid, and whoever holds
 * one can submit it and set the allowance again. If that second call cannot be made or is
 * declined the revoke still stands and the result says the permits are not ended.
 */
export async function executeRevoke(deps: RevokeDeps, input: RevokeInput): Promise<RevokeResult> {
  const call = deps.builder.build(input.record);
  if (call === null) return { kind: 'unavailable' };
  const revoked = await sendCall(deps, input, call, input.record);
  if (revoked.kind !== 'sent' || input.record.standard !== 'permit2') return revoked;
  return { ...revoked, permits: await endSignedPermits(deps, input) };
}

async function endSignedPermits(
  deps: RevokeDeps,
  input: RevokeInput,
): Promise<'cancelled' | 'not-cancelled'> {
  const pair = deps.access.signingPair(input.chain);
  if (pair === null) return 'not-cancelled';
  const { record } = input;
  const nonce = await settled(deps.sleep ?? timerSleep, () =>
    readPermit2Nonce(pair, input.from, record.token, record.spender),
  );
  if (nonce === null) return 'not-cancelled';
  const call = deps.builder.invalidatePermits(record, nonce);
  if (call === null) return 'not-cancelled';
  const result = await sendCall(deps, input, call, record);
  return result.kind === 'sent' ? 'cancelled' : 'not-cancelled';
}

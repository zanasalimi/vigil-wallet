import type { Hex } from 'viem';

import type { ChainAccess } from '../rpc/access';
import { implementationChanged } from '../signing/implementation';
import type { RiskLookup, SubjectLookup } from '../signing/riskVerdicts';
import type { WalletId, TransactionSigner } from '../signing/signer';
import { recordSend, rememberResolution, type PersonaData, type SentKind } from '../store/persona';
import type { Store } from '../store/store';
import { broadcastTransaction, type BroadcastFailure } from './broadcast';
import { checkSend, type SendChecks } from './checks';
import type { VerdictInput, VerdictResult } from '../api/simulate';
import type { PreparedSend, SendDraft } from './prepare';

export interface ExecuteDeps {
  access: ChainAccess;
  signer: TransactionSigner;
  persona: Store<PersonaData>;
  nowMs: () => number;
  /** Asks the backend to simulate the transaction. Absent when no backend is configured. */
  verdict?: (query: VerdictInput) => Promise<VerdictResult>;
  /** Asks the backend about one address. Absent when no backend is configured. */
  risk?: RiskLookup;
  /** The addresses the core says the transaction touches, and in what role. */
  riskSubjects?: SubjectLookup;
}

export interface ExecuteInput {
  draft: SendDraft;
  prepared: PreparedSend;
  walletId: WalletId;
  /** The ENS name the user typed, remembered after a successful send. */
  recipientName: string | null;
  symbol: string;
  decimals: number;
  kind?: SentKind;
  replaces?: Hex;
  /** Answers the checks stage already collected for these exact bytes; asked again when absent. */
  checks?: SendChecks;
}

export type ExecuteResult =
  | { kind: 'sent'; hash: Hex }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' }
  | { kind: 'broadcast-failed'; reason: BroadcastFailure };

/** What the native sheet signed, kept until it is broadcast. */
export interface SignedSend {
  rawTransaction: Hex;
  checks: SendChecks;
}

export type SignResult =
  | { kind: 'signed'; signed: SignedSend }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' };

export type BroadcastResult =
  | { kind: 'sent'; hash: Hex }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'broadcast-failed'; reason: BroadcastFailure };

/**
 * How long answers from the checks stage are handed on as they are. The server signs a
 * simulation for 60 seconds, and the hold and the fingerprint still come after this point, so
 * an answer older than this is asked for again rather than reaching the core expired.
 */
export const checksReuseMs = 40_000;

/**
 * Hands the transaction to the native sheet. The wait here is the person reading and confirming,
 * so it is kept apart from the broadcast, whose wait is the network's and has its own ladder.
 */
export async function signSend(deps: ExecuteDeps, input: ExecuteInput): Promise<SignResult> {
  // A missing verdict is not an error: the core marks the transaction as unchecked and asks
  // for more from the user, so every failure here only narrows what is handed over.
  const reusable =
    input.checks?.checkedAtMs !== undefined &&
    deps.nowMs() - input.checks.checkedAtMs < checksReuseMs;
  const checks =
    (reusable ? input.checks : undefined) ??
    (await checkSend(deps, {
      chainId: input.draft.chain.id,
      from: input.draft.from,
      unsignedTransaction: input.prepared.unsignedTransaction,
      headBlock: input.prepared.headBlock ?? null,
    }));
  const verdict = checks.verdict;
  const outcome = await deps.signer.requestSignature({
    ...input.prepared.request,
    walletId: input.walletId,
    verdicts: [...(verdict?.ok === true ? [verdict.verdict] : []), ...checks.riskVerdicts],
  });
  if (outcome.kind !== 'signed') return outcome;
  return { kind: 'signed', signed: { rawTransaction: outcome.rawTransaction, checks } };
}

/** Broadcasts what was signed and keeps the raw bytes for speed up, cancel and "send again". */
export async function broadcastSend(
  deps: ExecuteDeps,
  input: ExecuteInput,
  signed: SignedSend,
): Promise<BroadcastResult> {
  const verdict = signed.checks.verdict;
  // An upgrade between simulation and inclusion is the attack the simulation cannot see, so a
  // proxy that now points elsewhere stops the broadcast.
  if (
    verdict?.ok === true &&
    (await implementationChanged(deps.access, input.draft.chain, verdict.implementations))
  ) {
    return { kind: 'blocked', reasons: ['implementation_changed'] };
  }

  const sent = await broadcastTransaction(deps.access, input.draft.chain, signed.rawTransaction);
  if (!sent.ok) return { kind: 'broadcast-failed', reason: sent.reason };

  deps.persona.set((data) => {
    const withRecord = recordSend(data, {
      hash: sent.hash,
      chainId: input.draft.chain.id,
      from: input.draft.from,
      to: input.draft.recipient,
      recipientName: input.recipientName,
      token: input.draft.asset.kind === 'token' ? input.draft.asset.address : null,
      amount: input.draft.amount,
      symbol: input.symbol,
      decimals: input.decimals,
      nonce: input.prepared.nonce,
      rawTransaction: signed.rawTransaction,
      sentAtMs: deps.nowMs(),
      kind: input.kind ?? 'send',
      replaces: input.replaces ?? null,
      status: 'pending',
      feePaid: null,
      maxFeePerGas: input.prepared.maxFeePerGas,
      maxPriorityFeePerGas: input.prepared.maxPriorityFeePerGas,
      gasLimit: input.prepared.gasLimit,
      l1FeeBuffer: input.prepared.l1FeeBuffer,
    });
    // The name-to-address mapping is trusted for the next send only after this one succeeded.
    return input.recipientName === null
      ? withRecord
      : rememberResolution(withRecord, input.recipientName, input.draft.recipient);
  });
  return { kind: 'sent', hash: sent.hash };
}

/** Signs and broadcasts in one go, for flows with nothing to show between the two. */
export async function executeSend(deps: ExecuteDeps, input: ExecuteInput): Promise<ExecuteResult> {
  const result = await signSend(deps, input);
  if (result.kind !== 'signed') return result;
  return broadcastSend(deps, input, result.signed);
}

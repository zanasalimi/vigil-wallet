import type { Hex } from 'viem';

import type { RiskQuery, RiskResult } from '../api/risk';

import type { ChainAccess } from '../rpc/access';
import { implementationChanged } from '../signing/implementation';
import type { RiskSubject, SubjectRequest } from '../signing/riskSubjects';
import type { SignerRef, SigningVerdict, TransactionSigner } from '../signing/signer';
import { recordSend, rememberResolution, type PersonaData, type SentKind } from '../store/persona';
import type { Store } from '../store/store';
import { broadcastTransaction, type BroadcastFailure } from './broadcast';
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
  risk?: (query: RiskQuery) => Promise<RiskResult>;
  /** The addresses the core says the transaction touches, and in what role. */
  riskSubjects?: (request: SubjectRequest) => RiskSubject[] | null;
}

export interface RiskVerdictDeps {
  risk?: ExecuteDeps['risk'];
  riskSubjects?: ExecuteDeps['riskSubjects'];
}

/**
 * Signed risk answers for every address the core says the transaction touches. The core treats
 * a target or recipient without one as unchecked, so a plain send needs them to look safe. A
 * failed lookup is left out, which only makes signing harder.
 */
export async function transactionRiskVerdicts(
  deps: RiskVerdictDeps,
  query: { chainId: number; from: string; unsignedTransaction: Hex; headBlock: bigint | null },
): Promise<SigningVerdict[]> {
  const { risk, riskSubjects } = deps;
  if (risk === undefined || riskSubjects === undefined) return [];
  const subjects = riskSubjects({
    kind: 'transaction',
    chainId: query.chainId,
    from: query.from,
    unsignedTransaction: query.unsignedTransaction,
  });
  if (subjects === null || subjects.length === 0) return [];
  const answers = await Promise.all(
    subjects.map((subject) =>
      risk({ chainId: query.chainId, ...subject, headBlock: query.headBlock }).catch(() => null),
    ),
  );
  return answers.flatMap((answer) => (answer?.ok === true ? [answer.verdict] : []));
}

export interface ExecuteInput {
  draft: SendDraft;
  prepared: PreparedSend;
  signer: SignerRef;
  /** The ENS name the user typed, remembered after a successful send. */
  recipientName: string | null;
  symbol: string;
  decimals: number;
  kind?: SentKind;
  replaces?: Hex;
}

export type ExecuteResult =
  | { kind: 'sent'; hash: Hex }
  | { kind: 'cancelled' }
  | { kind: 'blocked'; reasons: readonly string[] }
  | { kind: 'locked' }
  | { kind: 'unavailable' }
  | { kind: 'broadcast-failed'; reason: BroadcastFailure };

/**
 * Hands the transaction to the native sheet and, only if the user signs there, broadcasts it
 * and keeps the raw bytes for speed up, cancel and "send again".
 */
export async function executeSend(deps: ExecuteDeps, input: ExecuteInput): Promise<ExecuteResult> {
  // A missing verdict is not an error: the core marks the transaction as unchecked and asks
  // for more from the user, so every failure here only narrows what is handed over.
  const query = {
    chainId: input.draft.chain.id,
    from: input.draft.from,
    unsignedTransaction: input.prepared.unsignedTransaction,
    headBlock: input.prepared.headBlock ?? null,
  };
  const [verdict, riskVerdicts] = await Promise.all([
    deps.verdict?.(query).catch(() => null),
    transactionRiskVerdicts(deps, query),
  ]);
  const outcome = await deps.signer.requestSignature({
    ...input.prepared.request,
    signer: input.signer,
    verdicts: [...(verdict?.ok === true ? [verdict.verdict] : []), ...riskVerdicts],
  });
  if (outcome.kind !== 'signed') return outcome;

  // An upgrade between simulation and inclusion is the attack the simulation cannot see, so a
  // proxy that now points elsewhere stops the broadcast.
  if (
    verdict?.ok === true &&
    (await implementationChanged(deps.access, input.draft.chain, verdict.implementations))
  ) {
    return { kind: 'blocked', reasons: ['implementation_changed'] };
  }

  const sent = await broadcastTransaction(deps.access, input.draft.chain, outcome.rawTransaction);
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
      rawTransaction: outcome.rawTransaction,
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

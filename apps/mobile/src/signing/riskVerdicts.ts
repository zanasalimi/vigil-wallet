import type { Hex } from 'viem';

import type { RiskQuery, RiskResult } from '../api/risk';
import type { RiskSubject, SubjectRequest } from './riskSubjects';
import type { SigningVerdict } from './signer';

export type RiskLookup = (query: RiskQuery) => Promise<RiskResult>;
export type SubjectLookup = (request: SubjectRequest) => RiskSubject[] | null;

/**
 * Signed risk answers for the given addresses. A missing or failed answer is left out on
 * purpose: the core then treats that address as unchecked, which only makes signing harder.
 * The head is read only when there is something to ask.
 */
export async function signedRiskVerdicts(
  risk: RiskLookup | undefined,
  chainId: number,
  subjects: readonly RiskSubject[],
  head: () => Promise<bigint | null>,
): Promise<SigningVerdict[]> {
  if (risk === undefined || subjects.length === 0) return [];
  const headBlock = await head();
  const answers = await Promise.all(
    subjects.map((subject) => risk({ chainId, ...subject, headBlock }).catch(() => null)),
  );
  return answers.flatMap((answer) => (answer?.ok === true ? [answer.verdict] : []));
}

export interface TransactionRiskDeps {
  risk?: RiskLookup;
  riskSubjects?: SubjectLookup;
}

/**
 * Risk answers for every address the core says a transaction touches. The core treats a call
 * target or recipient without one as unchecked, so a plain send needs them to look safe.
 */
export async function transactionRiskVerdicts(
  deps: TransactionRiskDeps,
  query: { chainId: number; from: string; unsignedTransaction: Hex; headBlock: bigint | null },
): Promise<SigningVerdict[]> {
  if (deps.risk === undefined || deps.riskSubjects === undefined) return [];
  let subjects: RiskSubject[] | null;
  try {
    subjects = deps.riskSubjects({
      kind: 'transaction',
      chainId: query.chainId,
      from: query.from,
      unsignedTransaction: query.unsignedTransaction,
    });
  } catch {
    subjects = null;
  }
  return signedRiskVerdicts(deps.risk, query.chainId, subjects ?? [], () =>
    Promise.resolve(query.headBlock),
  );
}

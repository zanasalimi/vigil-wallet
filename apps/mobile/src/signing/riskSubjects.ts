import * as core from '@vigil/core-ffi';
import { getAddress, hexToBytes, isAddress, type Hex } from 'viem';

import type { RiskRole } from '../api/risk';

export interface RiskSubject {
  address: string;
  role: RiskRole;
}

/** The parts of the core's summary that name an address someone is given power over or paid. */
export interface SummaryParts {
  transaction?: { to?: string };
  calls: readonly { name?: string; args: readonly { path: string; value: string }[] }[];
  typedData?: {
    grants: readonly { spender: string }[];
    domain: { verifyingContract?: string };
  };
}

/**
 * Each subject is one rate-limited server lookup made before the sheet can show, so a request
 * that names hundreds of addresses must not be able to stall the sheet or flood the API.
 * Addresses beyond the cap are left out on purpose: the core finds a recipient or spender with
 * no counted verdict and raises "risk incomplete", so such a request is never shown as verified.
 */
export const maxRiskSubjects = 12;

// The core names the address arguments of every call it lists with these paths, so the sheet
// asks about whatever the core says moves assets or permissions, whatever the function is called.
const spenderPaths = new Set(['spender', 'operator']);
const recipientPaths = new Set(['to', 'recipient']);

/**
 * Who the sheet should have a risk answer for. The core decides what the request does; this
 * only reads its summary, so a dapp cannot choose which addresses are looked up.
 */
export function subjectsOfSummary(summary: SummaryParts): RiskSubject[] {
  const found: RiskSubject[] = [];
  const add = (value: string | undefined, role: RiskRole) => {
    if (value === undefined || !isAddress(value, { strict: false })) return;
    const address = getAddress(value);
    if (found.some((entry) => entry.address === address && entry.role === role)) return;
    if (new Set([...found.map((entry) => entry.address), address]).size > maxRiskSubjects) return;
    found.push({ address, role });
  };
  add(summary.transaction?.to, 'target');
  for (const call of summary.calls) {
    for (const arg of call.args) {
      if (spenderPaths.has(arg.path)) add(arg.value, 'spender');
      if (recipientPaths.has(arg.path)) add(arg.value, 'recipient');
    }
  }
  for (const grant of summary.typedData?.grants ?? []) add(grant.spender, 'spender');
  add(summary.typedData?.domain.verifyingContract, 'target');
  return found;
}

export type SubjectRequest =
  | { kind: 'transaction'; chainId: number; from: string; unsignedTransaction: Hex }
  | { kind: 'typed_data'; chainId: number; from: string; json: string };

/** Summarises the request in the core with no verdicts, to learn whom to ask about. */
export function coreRiskSubjects(request: SubjectRequest): RiskSubject[] | null {
  try {
    const signer = core.Signer.Derived.new({ index: 0 });
    const chainId = BigInt(request.chainId);
    const bytes =
      request.kind === 'transaction'
        ? new Uint8Array(hexToBytes(request.unsignedTransaction))
        : new TextEncoder().encode(request.json);
    const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const signRequest =
      request.kind === 'transaction'
        ? core.SignRequest.Transaction.new({ signer, chainId, tx: body })
        : core.SignRequest.TypedData.new({ signer, chainId, json: body });
    const { summary } = core.summarize(
      signRequest,
      [],
      {
        requester: core.Requester.Wallet.new(),
        clientCautions: [],
        assets: [],
      },
      request.from,
    );
    return subjectsOfSummary(summary);
  } catch {
    return null;
  }
}

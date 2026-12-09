import * as core from '@vigil/core-ffi';
import { getAddress, hexToBytes, isAddress, type Hex } from 'viem';

import type { RiskRole } from '../api/risk';

export interface RiskSubject {
  address: string;
  role: RiskRole;
}

interface OrderItemParts {
  asset: { tag: string; inner?: { token?: string } };
}

/** The parts of the core's summary that name an address someone is given power over or paid. */
export interface SummaryParts {
  transaction?: { to?: string };
  calls: readonly { name?: string; args: readonly { path: string; value: string }[] }[];
  typedData?: {
    grants: readonly { spender: string }[];
    domain: { verifyingContract?: string };
    order?: { gives: readonly OrderItemParts[]; gets: readonly OrderItemParts[] };
  };
}

// The core names the address arguments of every call it lists with these paths, so the sheet
// asks about whatever the core says moves assets or permissions, whatever the function is called.
const spenderPaths = new Set(['spender', 'operator']);
const recipientPaths = new Set(['to', 'recipient']);

/** What a bid pays for: the collections an order that pays in coin or tokens receives. */
function bidCollections(order: NonNullable<SummaryParts['typedData']>['order']): string[] {
  if (order === undefined || order.gives.length === 0) return [];
  const paysInMoney = order.gives.every(
    (item) => item.asset.tag === 'Native' || item.asset.tag === 'Erc20',
  );
  if (!paysInMoney) return [];
  return order.gets.flatMap((item) =>
    (item.asset.tag === 'Erc721' || item.asset.tag === 'Erc1155') &&
    item.asset.inner?.token !== undefined
      ? [item.asset.inner.token]
      : [],
  );
}

/**
 * Who the sheet should have a risk answer for. The core decides what the request does; this
 * only reads its summary, so a dapp cannot choose which addresses are looked up.
 *
 * Each subject is one rate-limited server lookup made before the sheet can show, so the number
 * is capped by the limit the core owns. The core blocks a request that names more addresses
 * than that, so the ones past it are never left unasked in a request that can be signed.
 */
export function subjectsOfSummary(summary: SummaryParts): RiskSubject[] {
  const limit = core.maxRiskSubjects();
  const found: RiskSubject[] = [];
  const add = (value: string | undefined, role: RiskRole) => {
    if (value === undefined || !isAddress(value, { strict: false })) return;
    const address = getAddress(value);
    if (found.some((entry) => entry.address === address && entry.role === role)) return;
    if (new Set([...found.map((entry) => entry.address), address]).size > limit) return;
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
  for (const collection of bidCollections(summary.typedData?.order)) add(collection, 'target');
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
        vaults: [],
        permit2Reads: [],
      },
      request.from,
    );
    return subjectsOfSummary(summary);
  } catch {
    return null;
  }
}

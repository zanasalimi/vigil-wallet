import type { SupportedChain } from '../chains/chains';
import { confirmApprovals, type Confirmation } from '../approvals/confirm';
import type { ApprovalRecord } from '../approvals/types';
import type { ChainAccess } from '../rpc/access';
import type { Address } from 'viem';

export interface ExposureDeps {
  confirm(records: readonly ApprovalRecord[]): Promise<Confirmation[]>;
  balanceOf(token: Address): Promise<bigint | null>;
}

export interface ExposureItem {
  record: ApprovalRecord;
  confirmation: Confirmation;
  /** The smaller of balance and allowance, or null when the chain could not say. */
  exposed: bigint | null;
}

export interface ExposureRead {
  items: readonly ExposureItem[];
  /** At least one grant can move something right now. */
  live: boolean;
  /** At least one grant could not be read, so "zero" cannot be claimed. */
  unknown: boolean;
}

/**
 * What a flagged contract could move from this account right now, read from the chain and not
 * from the server: for each grant the smaller of the allowance and the balance.
 */
export async function readExposure(
  deps: ExposureDeps,
  records: readonly ApprovalRecord[],
): Promise<ExposureRead> {
  if (records.length === 0) return { items: [], live: false, unknown: false };
  const confirmations = await deps.confirm(records);
  const items: ExposureItem[] = [];
  for (const [at, record] of records.entries()) {
    const confirmation = confirmations[at] ?? { kind: 'unconfirmed' };
    items.push({ record, confirmation, exposed: await figureOf(deps, record, confirmation) });
  }
  const live = items.some(
    (item) =>
      item.confirmation.kind === 'active' &&
      (item.exposed === null ? isOperator(item) : item.exposed > 0n),
  );
  const unknown = items.some(
    (item) =>
      item.confirmation.kind === 'unconfirmed' ||
      (item.confirmation.kind === 'active' && item.exposed === null && !isOperator(item)),
  );
  return { items, live, unknown };
}

const isOperator = (item: ExposureItem): boolean =>
  item.confirmation.kind === 'active' && item.confirmation.amount === null;

async function figureOf(
  deps: ExposureDeps,
  record: ApprovalRecord,
  confirmation: Confirmation,
): Promise<bigint | null> {
  if (confirmation.kind === 'gone') return 0n;
  if (confirmation.kind !== 'active' || confirmation.amount === null) return null;
  const balance = await deps.balanceOf(record.token);
  if (balance === null) return null;
  return balance < confirmation.amount ? balance : confirmation.amount;
}

/** The real readers for one chain and account. */
export function chainExposureDeps(
  access: ChainAccess,
  chain: SupportedChain,
  account: Address,
  nowSeconds: number,
): ExposureDeps {
  const readers = access.display(chain, 2);
  return {
    confirm: (records) => confirmApprovals(readers, account, records, nowSeconds),
    async balanceOf(token) {
      for (const reader of readers) {
        try {
          const head = await reader.head();
          return (await reader.tokenBalances(account, [token], head.number))[0] ?? null;
        } catch {
          // The next endpoint may answer.
        }
      }
      return null;
    },
  };
}

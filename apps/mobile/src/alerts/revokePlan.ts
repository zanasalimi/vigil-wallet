import { isAddressEqual } from 'viem';

import type { ApprovalRow } from '../approvals/rows';
import { recordKey } from '../approvals/types';
import { formatTokenList } from '../money/amount';
import type { ExposureItem, ExposureRead } from './exposure';
import type { AtRisk } from './present';
import type { Alert } from './types';

/** The approval rows an alert is about: the flagged spender, on the alert's own chain. */
export function rowsForAlert(
  rows: readonly ApprovalRow[],
  alert: Pick<Alert, 'chainId' | 'address'>,
): ApprovalRow[] {
  return rows.filter(
    (row) => row.chainId === alert.chainId && isAddressEqual(row.spender, alert.address),
  );
}

function exposureOf(row: ApprovalRow, read: ExposureRead): ExposureItem | undefined {
  return read.items.find(
    (item) =>
      recordKey(item.record) ===
      [
        row.standard,
        row.token.toLowerCase(),
        row.spender.toLowerCase(),
        row.tokenId?.toString() ?? '',
      ].join('|'),
  );
}

/** Largest exposure first, so one tap goes after the money that matters most. */
export function orderByExposure(
  rows: readonly ApprovalRow[],
  read: ExposureRead | null,
): ApprovalRow[] {
  if (read === null) return [...rows];
  const figure = (row: ApprovalRow): bigint => exposureOf(row, read)?.exposed ?? -1n;
  return [...rows].sort((a, b) => {
    const left = figure(a);
    const right = figure(b);
    return left === right ? 0 : left > right ? -1 : 1;
  });
}

/** The biggest figure the chain gave, for the alert sentence; null when none was read. */
export function headline(rows: readonly ApprovalRow[], read: ExposureRead | null): AtRisk | null {
  if (read === null) return null;
  const [first] = orderByExposure(rows, read);
  if (first === undefined || first.decimals === null) return null;
  const exposed = exposureOf(first, read)?.exposed ?? null;
  if (exposed === null) return null;
  return { amount: formatTokenList(exposed, first.decimals), symbol: first.symbol };
}

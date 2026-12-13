import { copy } from '../copy/copy';
import { amountText, isUnlimited, type ApprovalRow } from './rows';

/** Red rows, and caution rows that are unlimited: what the Home warning is about. */
export function flaggedRows(rows: readonly ApprovalRow[]): ApprovalRow[] {
  return rows.filter(
    (row) => row.risk.level === 'red' || (row.risk.level === 'caution' && isUnlimited(row)),
  );
}

/** Identifies the flagged set, so a dismissal holds only until the set changes. */
export function flaggedSignature(rows: readonly ApprovalRow[]): string {
  return flaggedRows(rows)
    .map((row) => row.key)
    .sort()
    .join(',');
}

export interface HomeApprovalBanner {
  title: string;
  message: string;
  signature: string;
}

/** The warning on Home, or null when nothing is flagged or the user already dismissed this set. */
export function homeBanner(
  rows: readonly ApprovalRow[],
  dismissedSignature: string,
): HomeApprovalBanner | null {
  const flagged = flaggedRows(rows);
  const signature = flaggedSignature(rows);
  const [only] = flagged;
  if (only === undefined || signature === dismissedSignature) return null;
  return flagged.length === 1
    ? {
        title: copy.approvals.bannerOneTitle,
        message: copy.approvals.bannerOne(amountText(only)),
        signature,
      }
    : {
        title: copy.approvals.bannerTitle(flagged.length),
        message: copy.approvals.bannerMany,
        signature,
      };
}

import type { Address } from 'viem';

import type { BadgeVariant } from '../components/Badge';
import { formatTokenDetail, isReadableDecimals } from '../money/amount';
import type { ApprovalRecord, ApprovalStandard, SpenderRisk } from './types';

export type BadgeKind =
  | 'verified'
  | 'unverified'
  | 'new'
  | 'old'
  | 'not_a_contract'
  | 'reported'
  | 'hacked'
  | 'not_checked';

export type RowLevel = 'red' | 'caution' | 'safe' | 'unknown';

export interface RowRisk {
  level: RowLevel;
  badge: BadgeKind;
  reasons: readonly string[];
}

/** One approval as the list shows it, after the chain was read. */
export interface ApprovalRow {
  /** Unique per grant: standard, token, spender and token id. */
  key: string;
  chainId: number;
  token: Address;
  spender: Address;
  standard: ApprovalStandard;
  tokenId: bigint | null;
  /** The chain's figure. Null for an operator grant, an NFT or a row the chain read failed for. */
  amount: bigint | null;
  /** False when the chain read failed: the row stays and says so. */
  confirmed: boolean;
  /**
   * True only when the chain itself reports a live grant this build knows how to clear. A row
   * that could not be read, or whose token calls itself an ERC-721, is shown but never revoked.
   */
  revocable: boolean;
  /** Whether the token is in the bundled list. A symbol from the chain is only a claim. */
  tokenListed: boolean;
  approvedAtMs: number | null;
  risk: RowRisk;
  symbol: string;
  /** Null for a token whose decimals are unreadable. */
  decimals: number | null;
}

export type ApprovalFilter = 'all' | 'risky' | 'unlimited';

const day = 86_400_000;
const oldAfterMs = 90 * day;
const staleAfterMs = 7 * day;
const tokenUnlimited = 2n ** 255n;
const permit2Unlimited = 2n ** 159n;

// Most severe first, so the single badge of a row is the first match.
const badgeByReason: readonly (readonly [string, BadgeKind, RowLevel])[] = [
  ['hack_flag_red', 'hacked', 'red'],
  ['phishing_address', 'reported', 'red'],
  ['spender_is_eoa', 'not_a_contract', 'red'],
  ['unverified_contract', 'unverified', 'caution'],
  ['spender_unknown', 'unverified', 'caution'],
  ['spender_young', 'new', 'caution'],
  ['risk_incomplete', 'not_checked', 'caution'],
];

const unchecked: RowRisk = { level: 'unknown', badge: 'not_checked', reasons: [] };

/**
 * The badge and level of one row. A reason this build does not know still counts as a caution,
 * and risk data older than seven days is not shown as current.
 */
export function riskOf(
  entry: SpenderRisk | undefined,
  approvedAtMs: number | null,
  nowMs: number,
  dataAgeMs: number,
): RowRisk {
  if (entry === undefined || dataAgeMs > staleAfterMs) return unchecked;
  const found = badgeByReason.find(([reason]) => entry.reasons.includes(reason));
  if (found !== undefined) return { level: found[2], badge: found[1], reasons: entry.reasons };
  if (entry.level === 'red') return { level: 'red', badge: 'not_checked', reasons: entry.reasons };
  if (entry.level === 'caution' || entry.reasons.length > 0) {
    return { level: 'caution', badge: 'not_checked', reasons: entry.reasons };
  }
  if (approvedAtMs !== null && nowMs - approvedAtMs >= oldAfterMs) {
    return { level: 'caution', badge: 'old', reasons: entry.reasons };
  }
  return { level: 'safe', badge: 'verified', reasons: entry.reasons };
}

export function isUnlimited(row: ApprovalRow): boolean {
  if (row.amount === null) return false;
  if (row.standard === 'permit2') return row.amount >= permit2Unlimited;
  return row.standard === 'erc20' && row.amount >= tokenUnlimited;
}

function rank(row: ApprovalRow): number {
  if (row.risk.level === 'red') return 0;
  if (row.risk.level === 'caution') return 1;
  return isUnlimited(row) ? 2 : 3;
}

/** Red, then caution, then unlimited, then the oldest grant first. */
export function compareRows(a: ApprovalRow, b: ApprovalRow): number {
  const byRank = rank(a) - rank(b);
  if (byRank !== 0) return byRank;
  return (a.approvedAtMs ?? 0) - (b.approvedAtMs ?? 0);
}

export function filterRows(rows: readonly ApprovalRow[], filter: ApprovalFilter): ApprovalRow[] {
  switch (filter) {
    case 'all':
      return [...rows];
    case 'risky':
      return rows.filter((row) => row.risk.level === 'red' || row.risk.level === 'caution');
    case 'unlimited':
      return rows.filter(isUnlimited);
  }
}

/** "today", "41 days", "4 months", "2 years": the age of a grant for the list row. */
export function ageText(sinceMs: number | null, nowMs: number): string {
  if (sinceMs === null) return '';
  const days = Math.max(0, Math.floor((nowMs - sinceMs) / day));
  if (days < 1) return 'today';
  if (days === 1) return '1 day';
  if (days < 60) return `${String(days)} days`;
  if (days < 730) return `${String(Math.floor(days / 30))} months`;
  return `${String(Math.floor(days / 365))} years`;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function titleOf(row: ApprovalRow): string {
  return shortAddress(row.spender);
}

/** Only fungible grants are judged against the token list; NFT collections are never on it. */
export function unverifiedTokenFlag(row: ApprovalRow): boolean {
  return !row.tokenListed && (row.standard === 'erc20' || row.standard === 'permit2');
}

/** "Unlimited USDC", "1,234.5 USDC", "APE #7", "All ITEM". Exact digits, never rounded. */
export function amountText(row: ApprovalRow): string {
  switch (row.standard) {
    case 'erc721':
      return `${row.symbol} #${row.tokenId?.toString() ?? '?'}`;
    case 'erc721_all':
    case 'erc1155_all':
      return `All ${row.symbol}`;
    case 'erc20':
    case 'permit2':
      if (row.amount === null) return row.symbol;
      if (isUnlimited(row)) return `Unlimited ${row.symbol}`;
      return row.decimals !== null && isReadableDecimals(row.decimals)
        ? `${formatTokenDetail(row.amount, row.decimals)} ${row.symbol}`
        : `${row.amount.toString()} ${row.symbol}`;
  }
}

export interface BadgeText {
  label: string;
  variant: BadgeVariant;
  help: string;
}

const badges: Readonly<Record<BadgeKind, BadgeText>> = {
  verified: {
    label: 'Verified',
    variant: 'safe',
    help: "Its source code is published and matches the contract. That doesn't mean it's safe.",
  },
  unverified: {
    label: 'Unverified',
    variant: 'warning',
    help: "Its source code isn't published, so no one can read what it does.",
  },
  new: {
    label: 'New',
    variant: 'warning',
    help: 'This contract was created less than 30 days ago.',
  },
  old: {
    label: 'Old',
    variant: 'warning',
    help: 'You approved this 90 or more days ago. Revoke it if you no longer use it.',
  },
  not_a_contract: {
    label: 'Not a contract',
    variant: 'danger',
    help: 'This is a regular wallet address, not an app. Nothing stops it taking everything you approved.',
  },
  reported: {
    label: 'Reported',
    variant: 'danger',
    help: 'This address is on a published scam list.',
  },
  hacked: {
    label: 'Hacked',
    variant: 'danger',
    help: 'This contract has been reported as hacked.',
  },
  not_checked: {
    label: 'Not checked',
    variant: 'neutral',
    help: "Vigil couldn't check this contract just now.",
  },
};

export function badgeCopy(kind: BadgeKind): BadgeText {
  return badges[kind];
}

export function rowFromRecord(input: {
  record: ApprovalRecord;
  chainId: number;
  key: string;
  amount: bigint | null;
  confirmed: boolean;
  revocable: boolean;
  tokenListed: boolean;
  risk: RowRisk;
  symbol: string;
  decimals: number | null;
}): ApprovalRow {
  const { record } = input;
  return {
    key: input.key,
    chainId: input.chainId,
    token: record.token,
    spender: record.spender,
    standard: record.standard,
    tokenId: record.tokenId,
    amount: input.amount,
    confirmed: input.confirmed,
    revocable: input.revocable,
    tokenListed: input.tokenListed,
    approvedAtMs: record.approvedAtMs,
    risk: input.risk,
    symbol: input.symbol,
    decimals: input.decimals,
  };
}

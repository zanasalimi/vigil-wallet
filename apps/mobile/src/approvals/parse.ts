import { getAddress, isAddress } from 'viem';

import {
  approvalStandards,
  type ApprovalRecord,
  type ApprovalsPage,
  type ApprovalStandard,
  type RiskLevel,
  type SpenderRisk,
} from './types';

const maxApprovals = 1000;
const maxRisk = 200;
const digits = /^\d{1,78}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function integer(value: unknown): bigint | null {
  return typeof value === 'string' && digits.test(value) ? BigInt(value) : null;
}

function standardOf(value: unknown): ApprovalStandard | null {
  return approvalStandards.find((standard) => standard === value) ?? null;
}

function record(raw: unknown): ApprovalRecord | null {
  if (!isRecord(raw)) return null;
  const standard = standardOf(raw['standard']);
  const { token, spender } = raw;
  const blockNumber = integer(raw['block_number']);
  if (
    standard === null ||
    typeof token !== 'string' ||
    typeof spender !== 'string' ||
    !isAddress(token, { strict: false }) ||
    !isAddress(spender, { strict: false }) ||
    blockNumber === null
  ) {
    return null;
  }
  const amount = raw['amount'] === null ? null : integer(raw['amount']);
  const tokenId = raw['token_id'] === null ? null : integer(raw['token_id']);
  if (
    (raw['amount'] !== null && amount === null) ||
    (raw['token_id'] !== null && tokenId === null)
  ) {
    return null;
  }
  const date = typeof raw['approved_at'] === 'string' ? Date.parse(raw['approved_at']) : Number.NaN;
  return {
    token: getAddress(token),
    spender: getAddress(spender),
    standard,
    amount,
    tokenId,
    blockNumber,
    approvedAtMs: Number.isNaN(date) ? null : date,
    tokenListed: typeof raw['token_listed'] === 'boolean' ? raw['token_listed'] : null,
  };
}

// A level or kind this build does not know is read as the most cautious value: red, and a
// plain address. The entry only drives a badge, so the worst case is a needless warning.
function levelOf(value: unknown): RiskLevel {
  return value === 'safe' || value === 'caution' ? value : 'red';
}

function riskEntry(raw: unknown): SpenderRisk | null {
  if (!isRecord(raw)) return null;
  const { spender, reasons } = raw;
  if (typeof spender !== 'string' || !isAddress(spender, { strict: false })) return null;
  return {
    spender: getAddress(spender),
    level: levelOf(raw['level']),
    kind: raw['kind'] === 'contract' ? 'contract' : 'eoa',
    reasons: Array.isArray(reasons)
      ? reasons.filter((reason): reason is string => typeof reason === 'string').slice(0, 16)
      : [],
  };
}

/**
 * The verified body of `POST /v1/approvals`. Anything that does not have the contract shape
 * gives null, which the caller reads as the backend being unavailable for that chain. A row
 * of a kind this build cannot revoke is left out rather than shown with a button that fails.
 */
export function parseApprovalsPage(body: Uint8Array): ApprovalsPage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const { approvals, risk, has_more: hasMore } = parsed;
  const toBlock = integer(parsed['to_block']);
  const headBlock = integer(parsed['head_block']);
  if (
    !Array.isArray(approvals) ||
    !Array.isArray(risk) ||
    approvals.length > maxApprovals ||
    risk.length > maxRisk ||
    toBlock === null ||
    headBlock === null ||
    toBlock > headBlock ||
    typeof hasMore !== 'boolean'
  ) {
    return null;
  }
  return {
    approvals: approvals.flatMap((entry) => record(entry) ?? []),
    risk: risk.flatMap((entry) => riskEntry(entry) ?? []),
    toBlock,
    headBlock,
    hasMore,
    // Absent means an older server, which never said; present but not a boolean is not trusted.
    riskComplete: parsed['risk_complete'] === undefined ? true : parsed['risk_complete'] === true,
  };
}

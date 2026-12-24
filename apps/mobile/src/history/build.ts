import type { Address, Hex } from 'viem';

import { findLookalike, sameAddress, type KnownAddress } from '../address/address';
import { chainById, nativeInfo } from '../chains/chains';
import type { TransferLog } from '../rpc/reader';
import type { ApprovalEvent, SentRecord, SentStatus } from '../store/persona';

export type HiddenReason =
  'forged-zero' | 'spam-token' | 'lookalike-sender' | 'zero-value' | 'dust';
export type HistoryFilter = 'all' | 'sent' | 'received' | 'approvals';

export interface LogObservation {
  log: TransferLog;
  atMs: number;
  /** Who sent the transaction that emitted the log; null when it could not be read. */
  txSender: Address | null;
}

export interface TokenFacts {
  symbol: string;
  decimals: number;
  /** Hidden as spam on the Home screen. */
  spam: boolean;
}

export interface HistoryEntry {
  id: string;
  chainId: number;
  hash: Hex;
  direction: 'sent' | 'received';
  status: SentStatus;
  token: Address | null;
  symbol: string;
  decimals: number;
  amount: bigint;
  counterparty: Address;
  counterpartyName: string | null;
  atMs: number;
  blockNumber: bigint | null;
  feePaid: bigint | null;
  local: SentRecord | null;
  /** Set for an approval an app asked for, granted or blocked. */
  event?: ApprovalEvent;
  hidden: HiddenReason | null;
}

export interface HistoryInput {
  account: Address;
  chainId: number;
  sent: readonly SentRecord[];
  /** Approvals apps asked for; older callers leave it out. */
  approvals?: readonly ApprovalEvent[];
  logs: readonly LogObservation[];
  known: readonly KnownAddress[];
  tokenInfo: (chainId: number, token: Address) => TokenFacts;
  nowMs: number;
}

export interface HistoryResult {
  visible: HistoryEntry[];
  hidden: HistoryEntry[];
}

function fromRecord(record: SentRecord): HistoryEntry {
  return {
    id: `${record.hash}:local`,
    chainId: record.chainId,
    hash: record.hash,
    direction: 'sent',
    status: record.status,
    token: record.token,
    symbol: record.symbol,
    decimals: record.decimals,
    amount: record.amount,
    counterparty: record.to,
    counterpartyName: record.recipientName,
    atMs: record.sentAtMs,
    blockNumber: null,
    feePaid: record.feePaid,
    local: record,
    hidden: null,
  };
}

function fromApproval(event: ApprovalEvent): HistoryEntry {
  return {
    id: `${event.id}:approval`,
    chainId: event.chainId,
    hash: event.hash ?? `0x${'0'.repeat(64)}`,
    direction: 'sent',
    status: event.status,
    token: event.token,
    symbol: event.symbol ?? '',
    decimals: event.decimals ?? 0,
    amount: event.amount,
    counterparty: event.spender,
    counterpartyName: null,
    atMs: event.atMs,
    blockNumber: null,
    feePaid: event.feePaid,
    local: null,
    event,
    hidden: null,
  };
}

/** Below a millionth of a coin of 18 decimals, worth nothing on any supported chain. */
const nativeDust = 10n ** 12n;

function hiddenReason(
  observation: LogObservation,
  facts: TokenFacts,
  account: Address,
  known: readonly KnownAddress[],
  nowMs: number,
): HiddenReason | null {
  const { log, txSender } = observation;
  const outgoing = sameAddress(log.from, account);
  if (outgoing) {
    // A zero-value "transfer from" the account that the account never signed is a forgery
    // planted to put a lookalike address into its history.
    return log.value === 0n && (txSender === null || !sameAddress(txSender, account))
      ? 'forged-zero'
      : null;
  }
  if (facts.spam) return 'spam-token';
  if (findLookalike(log.from, known, nowMs) !== null) return 'lookalike-sender';
  if (log.value === 0n) return 'zero-value';
  // A sliver of the native coin from a stranger is how a poisoner gets an address into history.
  if (
    log.token === null &&
    log.value < nativeDust &&
    !known.some((entry) => sameAddress(entry.address, log.from))
  ) {
    return 'dust';
  }
  return null;
}

/**
 * Merges what this install sent with transfers found in logs, and separates entries
 * that look planted: they are kept apart, never offered as Recent or Save.
 */
export function buildHistory(input: HistoryInput): HistoryResult {
  const localHashes = new Set(input.sent.map((record) => record.hash.toLowerCase()));
  const entries: HistoryEntry[] = input.sent
    .filter((record) => record.chainId === input.chainId && sameAddress(record.from, input.account))
    .map(fromRecord);
  for (const event of input.approvals ?? []) {
    if (event.chainId === input.chainId && sameAddress(event.from, input.account)) {
      entries.push(fromApproval(event));
    }
  }

  for (const observation of input.logs) {
    const { log } = observation;
    const outgoing = sameAddress(log.from, input.account);
    const incoming = sameAddress(log.to, input.account);
    if (!outgoing && !incoming) continue;
    if (localHashes.has(log.transactionHash.toLowerCase())) continue;
    const facts =
      log.token === null
        ? { ...nativeInfo(chainById(input.chainId)), spam: false }
        : input.tokenInfo(input.chainId, log.token);
    entries.push({
      id: `${log.transactionHash}:${String(log.logIndex)}`,
      chainId: input.chainId,
      hash: log.transactionHash,
      direction: outgoing ? 'sent' : 'received',
      status: 'confirmed',
      token: log.token,
      symbol: facts.symbol,
      decimals: facts.decimals,
      amount: log.value,
      counterparty: outgoing ? log.to : log.from,
      counterpartyName: null,
      atMs: observation.atMs,
      blockNumber: log.blockNumber,
      feePaid: null,
      local: null,
      hidden: hiddenReason(observation, facts, input.account, input.known, input.nowMs),
    });
  }

  entries.sort((a, b) => b.atMs - a.atMs);
  return {
    visible: entries.filter((entry) => entry.hidden === null),
    hidden: entries.filter((entry) => entry.hidden !== null),
  };
}

/** A revoke moves no money, so it lives under Approvals rather than Sent. */
export function isApproval(entry: HistoryEntry): boolean {
  return entry.local?.kind === 'revoke' || entry.event !== undefined;
}

/** Rows whose name, token symbol or address start with what was typed; local history only. */
export function searchEntries(entries: readonly HistoryEntry[], query: string): HistoryEntry[] {
  const needle = query.trim().toLowerCase();
  if (needle === '') return [...entries];
  const bare = needle.startsWith('0x') ? needle.slice(2) : needle;
  const startsWith = (address: string) => address.toLowerCase().slice(2).startsWith(bare);
  return entries.filter(
    (entry) =>
      (entry.counterpartyName ?? '').toLowerCase().includes(needle) ||
      entry.symbol.toLowerCase().includes(needle) ||
      startsWith(entry.counterparty) ||
      (entry.token !== null && startsWith(entry.token)),
  );
}

export function filterEntries(
  entries: readonly HistoryEntry[],
  filter: HistoryFilter,
): HistoryEntry[] {
  switch (filter) {
    case 'all':
      return [...entries];
    case 'approvals':
      return entries.filter(isApproval);
    case 'sent':
    case 'received':
      return entries.filter((entry) => entry.direction === filter && !isApproval(entry));
  }
}

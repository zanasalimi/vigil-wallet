import type { Address } from 'viem';

import type { WalletId } from '../../modules/signer';
import type { ScannedAllowance } from '../alerts/coreMatch';

export const approvalStandards = [
  'erc20',
  'erc721',
  'erc721_all',
  'erc1155_all',
  'permit2',
] as const;
export type ApprovalStandard = (typeof approvalStandards)[number];

/** One grant found in the logs. The amount is advisory: the chain is read before any row shows. */
export interface ApprovalRecord {
  token: Address;
  spender: Address;
  standard: ApprovalStandard;
  /** Null where an amount does not apply. */
  amount: bigint | null;
  /** Set for `erc721` only. */
  tokenId: bigint | null;
  blockNumber: bigint;
  /** Null when the server gave no usable date. */
  approvedAtMs: number | null;
  /**
   * The server's word on whether the token is on the reviewed list: null for NFT standards, for
   * an older server that does not say, and for a snapshot saved before the field existed.
   */
  tokenListed?: boolean | null;
}

export type RiskLevel = 'safe' | 'caution' | 'red';

/** The server's view of one spender, for display on the Approvals screen only. */
export interface SpenderRisk {
  spender: Address;
  level: RiskLevel;
  kind: 'eoa' | 'contract';
  reasons: readonly string[];
}

export interface ApprovalsPage {
  approvals: ApprovalRecord[];
  risk: SpenderRisk[];
  toBlock: bigint;
  headBlock: bigint;
  hasMore: boolean;
  /** False when the server left some spenders without a risk entry; they stay unchecked. */
  riskComplete: boolean;
}

/** At most this many records are kept per network, so the stored slot stays a fixed size. */
export const maxStoredRecords = 512;

/** What one account's scan of one network found, kept for offline display. */
export interface ApprovalsSnapshot {
  chainId: number;
  account: Address;
  /** The wallet the scan was for. Absent in snapshots stored before wallets were told apart. */
  walletId?: WalletId;
  records: ApprovalRecord[];
  risk: SpenderRisk[];
  /** The last block the scan covered; the next request starts after it. */
  toBlock: bigint;
  headBlock: bigint;
  /** When the backend last answered, which is the age of the risk data. */
  atMs: number;
  /** When the history was last read from the first block. Absent in snapshots stored before that was kept. */
  sweptAtMs?: number;
  /**
   * The last block of the last scan that ran to the end. Allowances granted at or below it were
   * already compared for alerts; absent in older snapshots, where `toBlock` stands in.
   */
  settledThrough?: bigint;
  /**
   * The allowances that scan reported. Kept on their own because rows found by a later, unfinished
   * read from the first block sit at old block numbers and must not count as compared.
   */
  baseline?: ScannedAllowance[];
}

export function recordKey(
  record: Pick<ApprovalRecord, 'standard' | 'token' | 'spender' | 'tokenId'>,
): string {
  return [
    record.standard,
    record.token.toLowerCase(),
    record.spender.toLowerCase(),
    record.tokenId === null ? '' : record.tokenId.toString(),
  ].join('|');
}

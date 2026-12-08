import type { Address } from 'viem';

export type NativeAgreement = 'agree' | 'disagree' | 'single';

export interface TokenBalance {
  token: Address;
  balance: bigint;
}

/** What one account holds on one network at a point in time, kept for offline display. */
export interface BalanceSnapshot {
  chainId: number;
  account: Address;
  native: bigint;
  nativeAgreement: NativeAgreement;
  tokens: readonly TokenBalance[];
  blockNumber: bigint;
  /** Wall-clock time of the read, in milliseconds. */
  atMs: number;
}

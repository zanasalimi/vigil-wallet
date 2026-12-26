import type { Address } from 'viem';

import type { WalletId } from '../../modules/signer';

import type { Flag, FlagFacts } from '../api/flags';

export const alertKinds = [
  'contract_hacked',
  'contract_upgraded',
  'contract_owner_changed',
  'vault_withdrawal_queued',
  'vault_config_changed',
  'unlimited_approval',
] as const;
export type AlertKind = (typeof alertKinds)[number];

export type AlertLevel = 'red' | 'caution';
export type AlertState = 'open' | 'acknowledged' | 'resolved' | 'expected';

/** Why a flag concerns this persona: it approved the contract, holds the token, or owns the vault. */
export type AlertRole = 'spender' | 'token' | 'vault';

/**
 * A local object made by matching a verified flag against one persona. The server never
 * sees it, so acknowledging and marking it expected need no request.
 */
export interface Alert {
  /** `kind | chain id | address | nonce or empty`, lower case. */
  key: string;
  kind: AlertKind;
  level: AlertLevel;
  chainId: number;
  address: Address;
  role: AlertRole;
  /** The wallet whose approval this alert is about. Absent for vault alerts and for older records. */
  walletId?: WalletId;
  /** Tells two alerts of one kind on one address apart; empty for most. */
  nonce: string;
  /** Only for `unlimited_approval`: the token the app was given unlimited access to. */
  token?: Address;
  flagId: string;
  blockNumber: bigint;
  /** Advisory server facts; shown only after the chain has been read. */
  facts: FlagFacts;
  state: AlertState;
  /** Times the same key came back; a repeat merges instead of adding a card. */
  count: number;
  firstSeenMs: number;
  lastSeenMs: number;
  /** When the user acknowledged it, or it resolved. */
  handledAtMs: number | null;
  /** Only for `expected`: when the hiding ends. */
  expectedUntilMs: number | null;
}

export interface ExpectedEntry {
  key: string;
  untilMs: number;
}

/** A vault this persona owns, as far as the alerts need to know. */
export interface OwnCancel {
  chainId: number;
  delay: Address;
  /** The `txNonce` the cancel moved the Delay to. */
  nonce: string;
}

/** One owned vault's registration with the server's watch set. */
export interface VaultWatchState {
  /** `chain id | safe`, lower case. */
  key: string;
  /** When the registration is next renewed, or retried after a failure. */
  nextAtMs: number;
  /** When the server last accepted it. Absent until it has. */
  registeredAtMs?: number;
  /**
   * The block the slot's contract first had code in, as a decimal string, found once per slot by
   * the slot plan. "0" means the search found nothing yet and runs again. Real and pad slots alike.
   */
  creationBlock?: string;
  /** The last attempt failed, so the server may not be watching this vault. */
  failed?: boolean;
}

/** Everything one persona keeps about alerts, in its sealed store. */
export interface AlertsData {
  items: readonly Alert[];
  /** The id of the newest flag this persona has matched; the shared cache is read past it. */
  watermark: bigint;
  expected: readonly ExpectedEntry[];
  /** Cancels this persona made itself, so the flag they cause is not shown as an attack. */
  ownCancels: readonly OwnCancel[];
  /** Set when the persona was away longer than the cache reaches. */
  missed: boolean;
  /** Registrations of this persona's vaults. Kept in its sealed store: they name its vaults. */
  watches: readonly VaultWatchState[];
}

export const emptyAlerts: AlertsData = {
  items: [],
  watermark: 0n,
  expected: [],
  ownCancels: [],
  missed: false,
  watches: [],
};

/** What a flag can concern: places this persona has approved, tokens it holds, vaults it owns. */
export interface ChainAddress {
  chainId: number;
  address: Address;
}

export interface WatchedVault {
  chainId: number;
  safe: Address;
  delay: Address;
}

export interface WatchView {
  spenders: readonly ChainAddress[];
  tokens: readonly ChainAddress[];
  vaults: readonly WatchedVault[];
}

/** What matching produced for one flag, before it is merged into the alert list. */
export interface AlertDraft {
  key: string;
  kind: AlertKind;
  level: AlertLevel;
  chainId: number;
  address: Address;
  role: AlertRole;
  walletId?: WalletId;
  nonce: string;
  token?: Address;
  flagId: string;
  blockNumber: bigint;
  facts: FlagFacts;
  /** How many flags of one batch the core merged into this draft. */
  count: number;
}

/** Decides which flags concern one persona. The core does it in production. */
export type FlagMatcher = (
  flags: readonly Flag[],
  view: WatchView,
  ownCancels: readonly OwnCancel[],
) => AlertDraft[];

export const maxAlerts = 200;
export const expectedDays = 30;

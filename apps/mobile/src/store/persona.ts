import type { Address, Hex } from 'viem';

import type { BalanceSnapshot } from '../balances/types';
import type { TokenChoice } from '../tokens/classify';

export interface Contact {
  name: string;
  address: Address;
}

export type SentStatus = 'pending' | 'confirmed' | 'failed' | 'replaced' | 'cancelled' | 'not-sent';
export type SentKind = 'send' | 'speed-up' | 'cancel';

/** A transaction this install broadcast, kept so it can be sped up, cancelled or sent again. */
export interface SentRecord {
  hash: Hex;
  chainId: number;
  from: Address;
  /** Who receives the value or tokens, not the token contract. */
  to: Address;
  recipientName: string | null;
  /** The token contract, or null for the native coin. */
  token: Address | null;
  amount: bigint;
  symbol: string;
  decimals: number;
  nonce: number;
  rawTransaction: Hex;
  sentAtMs: number;
  kind: SentKind;
  /** The hash this record replaces. */
  replaces: Hex | null;
  status: SentStatus;
  feePaid: bigint | null;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
  gasLimit: bigint;
  l1FeeBuffer: bigint;
}

export interface DiscoveredToken {
  chainId: number;
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
}

export interface ScannedRange {
  chainId: number;
  account: Address;
  /** Lowest block scanned so far. The scan continues below it. */
  lowestBlock: bigint;
  highestBlock: bigint;
}

/** Everything one persona keeps. It lives in the sealed persona store, never in plain storage. */
export interface PersonaData {
  contacts: readonly Contact[];
  sent: readonly SentRecord[];
  /** The address each ENS name pointed to the last time a send to it succeeded. */
  ensLast: Readonly<Record<string, Address>>;
  tokenChoices: Readonly<Record<string, TokenChoice>>;
  discovered: readonly DiscoveredToken[];
  balances: Readonly<Record<string, BalanceSnapshot>>;
  scanned: readonly ScannedRange[];
  historyNoteSeen: boolean;
  receiveBackupSheetSeen: boolean;
}

export const emptyPersona: PersonaData = {
  contacts: [],
  sent: [],
  ensLast: {},
  tokenChoices: {},
  discovered: [],
  balances: {},
  scanned: [],
  historyNoteSeen: false,
  receiveBackupSheetSeen: false,
};

export function tokenKey(chainId: number, address: string): string {
  return `${String(chainId)}:${address.toLowerCase()}`;
}

export function balanceKey(chainId: number, account: string): string {
  return `${String(chainId)}:${account.toLowerCase()}`;
}

export function recordSend(data: PersonaData, entry: SentRecord): PersonaData {
  return { ...data, sent: [entry, ...data.sent] };
}

export function setSentStatus(
  data: PersonaData,
  hash: Hex,
  status: SentStatus,
  feePaid: bigint | null = null,
): PersonaData {
  return {
    ...data,
    sent: data.sent.map((entry) =>
      entry.hash === hash ? { ...entry, status, feePaid: feePaid ?? entry.feePaid } : entry,
    ),
  };
}

export type AddContactResult = { ok: true; data: PersonaData } | { ok: false; existing: string };

export function addContact(data: PersonaData, contact: Contact): AddContactResult {
  const existing = data.contacts.find(
    (entry) => entry.address.toLowerCase() === contact.address.toLowerCase(),
  );
  if (existing !== undefined) return { ok: false, existing: existing.name };
  return { ok: true, data: { ...data, contacts: [...data.contacts, contact] } };
}

export function rememberResolution(data: PersonaData, name: string, address: Address): PersonaData {
  return { ...data, ensLast: { ...data.ensLast, [name]: address } };
}

export function setTokenChoice(
  data: PersonaData,
  chainId: number,
  address: string,
  choice: TokenChoice,
): PersonaData {
  return { ...data, tokenChoices: { ...data.tokenChoices, [tokenKey(chainId, address)]: choice } };
}

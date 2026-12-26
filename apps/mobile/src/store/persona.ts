import { getAddress, isAddress, type Address, type Hex } from 'viem';

import type { WalletSelectionData } from '../wallet/selection';
import { emptyAlerts, type AlertsData } from '../alerts/types';
import type { ApprovalsSnapshot } from '../approvals/types';
import type { BalanceSnapshot } from '../balances/types';
import type { TokenChoice } from '../tokens/classify';
import type { PendingVault, VaultRecord } from '../vaults/types';

export interface Contact {
  name: string;
  address: Address;
  /** A few words the person keeps about the contact, such as "Ledger". A contact saved earlier has none. */
  note?: string;
}

export type SentStatus = 'pending' | 'confirmed' | 'failed' | 'replaced' | 'cancelled' | 'not-sent';
export type SentKind = 'send' | 'speed-up' | 'cancel' | 'revoke';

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

/**
 * An approval an app asked for: granted once the network accepted it, or blocked before any
 * signature, so no gas was spent. The Activity list shows both; a revoke is a `SentRecord`.
 */
export interface ApprovalEvent {
  id: string;
  outcome: 'granted' | 'blocked';
  chainId: number;
  from: Address;
  token: Address;
  symbol: string | null;
  decimals: number | null;
  spender: Address;
  amount: bigint;
  /** False for the broad grant the core warns about. */
  limited: boolean;
  atMs: number;
  /** Null for a block. */
  hash: Hex | null;
  /** Pending until a receipt says otherwise; a block is always confirmed in the sense of settled. */
  status: SentStatus;
  feePaid: bigint | null;
}

export const maxApprovalEvents = 100;

export interface DiscoveredToken {
  chainId: number;
  address: Address;
  symbol: string;
  name: string;
  decimals: number;
  /** Set when an app asked for the token, so its page can say who added it and when. */
  addedBy?: { app: string; atMs: number };
}

export interface ScannedRange {
  chainId: number;
  account: Address;
  /** Lowest block scanned so far. The scan continues below it. */
  lowestBlock: bigint;
  highestBlock: bigint;
}

export type PhraseBackup =
  | { state: 'none' }
  | { state: 'checked'; atMs: number }
  // The user typed the words in, so they already hold them.
  | { state: 'imported' };

/** What protects this persona's funds if the phone is lost. */
export interface BackupStatus {
  phrase: PhraseBackup;
  /** When an encrypted backup file was last exported, or null if never. */
  file: { atMs: number } | null;
}

/** Whether the guardian words were written down and checked, kept apart from the wallet words. */
export type GuardianWordsBackup = { state: 'none' } | { state: 'checked'; atMs: number };

export function isBackedUp(status: BackupStatus): boolean {
  return status.phrase.state !== 'none' || status.file !== null;
}

export function markPhraseChecked(status: BackupStatus, atMs: number): BackupStatus {
  return { ...status, phrase: { state: 'checked', atMs } };
}

export function markPhraseImported(status: BackupStatus): BackupStatus {
  return { ...status, phrase: { state: 'imported' } };
}

export function markFileExported(status: BackupStatus, atMs: number): BackupStatus {
  return { ...status, file: { atMs } };
}

/** Everything one persona keeps. It lives in the sealed persona store, never in plain storage. */
export interface PersonaData {
  contacts: readonly Contact[];
  sent: readonly SentRecord[];
  /** Approvals dapps asked for, newest first, for the Activity list. */
  approvalLog: readonly ApprovalEvent[];
  /** The address each ENS name pointed to the last time a send to it succeeded. */
  ensLast: Readonly<Record<string, Address>>;
  tokenChoices: Readonly<Record<string, TokenChoice>>;
  discovered: readonly DiscoveredToken[];
  /** Tokens starred on their page, as `tokenKey` values; the native coin is keyed `native`. */
  starred: readonly string[];
  balances: Readonly<Record<string, BalanceSnapshot>>;
  /** The last approvals found per network and account, so the list opens at once and offline. */
  approvals: Readonly<Record<string, ApprovalsSnapshot>>;
  scanned: readonly ScannedRange[];
  historyNoteSeen: boolean;
  /** The first-time line about who receives the network fee has been read. */
  feeNoteSeen: boolean;
  receiveBackupSheetSeen: boolean;
  backup: BackupStatus;
  guardianWords: GuardianWordsBackup;
  /** The WalletConnect client's own records, kept per persona so no app link crosses personas. */
  walletConnect: Readonly<Record<string, string>>;
  /** Vaults this persona created. Public chain data only; the keys stay in the signer. */
  vaults: readonly VaultRecord[];
  /** Creations sent but not yet verified; one at most per vault, so a restart can pick them up. */
  pendingVaults: readonly PendingVault[];
  /** Alerts matched from the shared flag cache, with this persona's own watermark. */
  alerts: AlertsData;
  /** When each wake was handled; a wake that led to nothing is still a row, so the list tells nothing. */
  pushHistory: readonly PushEvent[];
  /**
   * A hash of the watched set this persona's share of the install's union filter was made from,
   * empty until the first update. The share's inserts live in the signer's sealed store.
   */
  filterKey: string;
  /** Whether a duress PIN was set, so a restore can offer to set it again. Never shown as a state. */
  duressSet: boolean;
  /** Set after a restore until the lost-phone review has been shown or skipped. */
  recoveryPending: boolean;
  /** The flagged set whose Home warning the user dismissed; it returns when the set changes. */
  approvalBannerDismissed: string;
  /** The screens open when the wallet locked, restored after this persona's next unlock. */
  stack: readonly string[];
  /** Whether the iPhone note about late alerts was closed on Home. */
  delayNoteDismissed: boolean;
  /** The list the Vault tab opens on. Kept per persona so the other persona never sees the choice. */
  vaultSegment: 'owned' | 'guarded';
  /** The person's own node address per network, by chain id. Kept per persona like every other choice. */
  rpcUrls: Readonly<Record<string, string>>;
  /** What the Home pill shows and the wallets the other tabs act for. Null until the first list read. */
  walletSelection: WalletSelectionData | null;
  /** The wallets whose "became a guardian account" notice was shown, so it is said once for each. */
  guardianNoticeSeen: readonly number[];
  /**
   * Set to 'pending' by the phrase restore, which the app itself ran, and to 'seen' once its note was closed.
   * Only that restore sets it: a new, decoy, backup-file or upgraded persona keeps null, so a decoy never shows it.
   */
  restoreNote: 'pending' | 'seen' | null;
  /** True once the wallet menu has opened with its one-line explainer, which is said once per persona. */
  walletMenuExplained: boolean;
}

export interface PushEvent {
  atMs: number;
  /** Whether the matching found an alert for this persona. */
  matched: boolean;
}

export const maxPushHistory = 50;

export const emptyPersona: PersonaData = {
  contacts: [],
  sent: [],
  approvalLog: [],
  ensLast: {},
  tokenChoices: {},
  discovered: [],
  starred: [],
  balances: {},
  approvals: {},
  scanned: [],
  historyNoteSeen: false,
  feeNoteSeen: false,
  receiveBackupSheetSeen: false,
  backup: { phrase: { state: 'none' }, file: null },
  guardianWords: { state: 'none' },
  walletConnect: {},
  vaults: [],
  pendingVaults: [],
  alerts: emptyAlerts,
  pushHistory: [],
  filterKey: '',
  duressSet: false,
  recoveryPending: false,
  approvalBannerDismissed: '',
  stack: [],
  delayNoteDismissed: false,
  vaultSegment: 'owned',
  rpcUrls: {},
  walletSelection: null,
  guardianNoticeSeen: [],
  restoreNote: null,
  walletMenuExplained: false,
};

export function setWalletSelection(data: PersonaData, next: WalletSelectionData): PersonaData {
  return { ...data, walletSelection: next };
}

/** Remembers that the notice for a wallet that became a guardian account was shown. */
export function markGuardianNoticeSeen(data: PersonaData, walletId: number): PersonaData {
  if (data.guardianNoticeSeen.includes(walletId)) return data;
  return { ...data, guardianNoticeSeen: [...data.guardianNoticeSeen, walletId] };
}

/** Moves the restore note on: 'pending' is only ever set by the phrase restore, 'seen' only closes a pending one. */
export function markWalletMenuExplained(data: PersonaData): PersonaData {
  return data.walletMenuExplained ? data : { ...data, walletMenuExplained: true };
}

export function setRestoreNote(data: PersonaData, note: 'pending' | 'seen'): PersonaData {
  if (note === 'seen' && data.restoreNote !== 'pending') return data;
  return { ...data, restoreNote: note };
}

/** Sets or, with null, clears the own node address of one network. */
export function setRpcUrl(data: PersonaData, chainId: number, url: string | null): PersonaData {
  const kept = Object.entries(data.rpcUrls).filter(([key]) => key !== String(chainId));
  const next: [string, string][] = url === null ? kept : [...kept, [String(chainId), url]];
  return { ...data, rpcUrls: Object.fromEntries(next) };
}

/** The stored addresses keyed by chain id, as the chain access takes them. */
export function rpcUrlsByChain(data: PersonaData): Record<number, string> {
  const out: Record<number, string> = {};
  for (const [key, url] of Object.entries(data.rpcUrls)) out[Number(key)] = url;
  return out;
}

export function tokenKey(chainId: number, address: string): string {
  return `${String(chainId)}:${address.toLowerCase()}`;
}

export function balanceKey(chainId: number, account: string): string {
  return `${String(chainId)}:${account.toLowerCase()}`;
}

export function recordSend(data: PersonaData, entry: SentRecord): PersonaData {
  return { ...data, sent: [entry, ...data.sent] };
}

export function recordApproval(data: PersonaData, event: ApprovalEvent): PersonaData {
  return { ...data, approvalLog: [event, ...data.approvalLog].slice(0, maxApprovalEvents) };
}

export function setApprovalStatus(
  data: PersonaData,
  id: string,
  status: SentStatus,
  feePaid: bigint | null,
): PersonaData {
  return {
    ...data,
    approvalLog: data.approvalLog.map((event) =>
      event.id === id ? { ...event, status, feePaid: feePaid ?? event.feePaid } : event,
    ),
  };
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

export const maxContactName = 24;
export const maxContactNote = 60;

export type ContactError =
  | { kind: 'name-empty' }
  | { kind: 'name-too-long' }
  | { kind: 'note-too-long' }
  | { kind: 'bad-address' }
  | { kind: 'duplicate'; existing: string }
  | { kind: 'missing' };

export type ContactResult = { ok: true; data: PersonaData } | { ok: false; error: ContactError };

export interface ContactInput {
  name: string;
  /** Typed or pasted by the person, so it is checked here, not trusted. */
  address: string;
  note?: string;
}

const sameContact = (entry: Contact, address: string): boolean =>
  entry.address.toLowerCase() === address.toLowerCase();

/** A name as the list shows it: one space between words, none at the ends, counted in characters. */
/** Length as a person counts it: an emoji is one character, not two code units. */
export function characterCount(text: string): number {
  return Array.from(text).length;
}

/**
 * What a person typed or pasted, without control and format characters: a direction override or a
 * zero-width character would let one name look like another in a list the person trusts.
 */
export function cleanContactText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanDetails(
  input: Pick<ContactInput, 'name' | 'note'>,
): { name: string; note: string | undefined } | ContactError {
  const name = cleanContactText(input.name);
  if (name === '') return { kind: 'name-empty' };
  if (characterCount(name) > maxContactName) return { kind: 'name-too-long' };
  const note = cleanContactText(input.note ?? '');
  if (characterCount(note) > maxContactNote) return { kind: 'note-too-long' };
  return { name, note: note === '' ? undefined : note };
}

function isFailure(
  value: { name: string; note: string | undefined } | ContactError,
): value is ContactError {
  return 'kind' in value;
}

export function addContact(data: PersonaData, input: ContactInput): ContactResult {
  const details = cleanDetails(input);
  if (isFailure(details)) return { ok: false, error: details };
  // A wrong mixed-case checksum is a typo, not a different address.
  if (!isAddress(input.address)) return { ok: false, error: { kind: 'bad-address' } };
  const address = getAddress(input.address);
  const existing = data.contacts.find((entry) => sameContact(entry, address));
  if (existing !== undefined)
    return { ok: false, error: { kind: 'duplicate', existing: existing.name } };
  const contact: Contact =
    details.note === undefined
      ? { name: details.name, address }
      : { name: details.name, address, note: details.note };
  return { ok: true, data: { ...data, contacts: [...data.contacts, contact] } };
}

/** Renames a contact or changes its note. The address is the key and never changes. */
export function updateContact(
  data: PersonaData,
  address: string,
  change: Pick<ContactInput, 'name' | 'note'>,
): ContactResult {
  const details = cleanDetails(change);
  if (isFailure(details)) return { ok: false, error: details };
  if (!data.contacts.some((entry) => sameContact(entry, address))) {
    return { ok: false, error: { kind: 'missing' } };
  }
  return {
    ok: true,
    data: {
      ...data,
      contacts: data.contacts.map((entry) =>
        sameContact(entry, address)
          ? details.note === undefined
            ? { name: details.name, address: entry.address }
            : { name: details.name, address: entry.address, note: details.note }
          : entry,
      ),
    },
  };
}

export function removeContact(data: PersonaData, address: string): PersonaData {
  if (!data.contacts.some((entry) => sameContact(entry, address))) return data;
  return { ...data, contacts: data.contacts.filter((entry) => !sameContact(entry, address)) };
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

export function toggleStar(
  data: PersonaData,
  chainId: number,
  address: string | null,
): PersonaData {
  const key = tokenKey(chainId, address ?? 'native');
  return {
    ...data,
    starred: data.starred.includes(key)
      ? data.starred.filter((entry) => entry !== key)
      : [...data.starred, key],
  };
}

/** Takes a token an app added back out of the list, with its choice and star. */
export function removeDiscovered(data: PersonaData, chainId: number, address: string): PersonaData {
  const key = tokenKey(chainId, address);
  return {
    ...data,
    discovered: data.discovered.filter((entry) => tokenKey(entry.chainId, entry.address) !== key),
    tokenChoices: Object.fromEntries(
      Object.entries(data.tokenChoices).filter(([entry]) => entry !== key),
    ),
    starred: data.starred.filter((entry) => entry !== key),
  };
}

/** Adds a vault, or replaces the record of the same Safe on the same chain. */
export function saveVault(data: PersonaData, record: VaultRecord): PersonaData {
  const same = (entry: VaultRecord): boolean =>
    entry.config.chainId === record.config.chainId &&
    entry.config.safe.toLowerCase() === record.config.safe.toLowerCase();
  return { ...data, vaults: [...data.vaults.filter((entry) => !same(entry)), record] };
}

const sameSafe = (a: PendingVault, safe: string): boolean =>
  a.config.safe.toLowerCase() === safe.toLowerCase();

/** Remembers a creation in flight, replacing an earlier entry for the same Safe. */
export function setPendingVault(data: PersonaData, pending: PendingVault): PersonaData {
  return {
    ...data,
    pendingVaults: [
      ...data.pendingVaults.filter((entry) => !sameSafe(entry, pending.config.safe)),
      pending,
    ],
  };
}

export function clearPendingVault(data: PersonaData, safe: string): PersonaData {
  return { ...data, pendingVaults: data.pendingVaults.filter((entry) => !sameSafe(entry, safe)) };
}

export function updateVault(
  data: PersonaData,
  safe: string,
  change: (record: VaultRecord) => VaultRecord,
): PersonaData {
  return {
    ...data,
    vaults: data.vaults.map((entry) =>
      entry.config.safe.toLowerCase() === safe.toLowerCase() ? change(entry) : entry,
    ),
  };
}

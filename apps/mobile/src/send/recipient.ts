import type { Address, Hex } from 'viem';

import {
  blockedReason,
  findLookalike,
  sameAddress,
  type BlockedReason,
  type KnownAddress,
} from '../address/address';
import type { Reading } from '../rpc/crossCheck';
import type { ClientCaution } from '../signing/signer';

export interface RecentRecipient {
  address: string;
  lastUsedAt: number;
  count: number;
}

export interface EnsContext {
  name: string;
  /** The address this name pointed to the last time a send to it succeeded. */
  previous: string | null;
  chainRecordMissing: boolean;
}

export interface OwnWallet {
  name: string;
  address: string;
  role: 'sender' | 'other' | 'watch' | 'vault';
  /** A vault exists on one network only. */
  chainId?: number;
}

export interface RecipientContext {
  contacts: readonly { name: string; address: string }[];
  /** Addresses this persona has sent to. Never filled from incoming transfers. */
  recents: readonly RecentRecipient[];
  /** Every wallet on this phone: the one sending, the others, and the ones only watched. */
  own: readonly OwnWallet[];
  tokenContracts: readonly string[];
  code: Reading<Hex>;
  ens: EnsContext | null;
  /** The address Vigil copied, when the user pasted a different one that is this recipient. */
  clipboardMismatch: string | null;
  now: number;
}

export type RecipientStatus =
  | { kind: 'blocked'; reason: BlockedReason }
  | { kind: 'clipboard-mismatch'; copied: string }
  | { kind: 'similar'; of: { address: string; label: string } }
  | { kind: 'ens-changed'; name: string; previous: string; current: string }
  | { kind: 'contract' }
  | { kind: 'delegated' }
  | { kind: 'own'; name: string; role: OwnWallet['role'] }
  | { kind: 'new' }
  | { kind: 'known'; name: string; times: number };

export interface RecipientAnalysis {
  /** The single most important status, shown in the field's status row. */
  status: RecipientStatus;
  /** Everything that applies, passed to the signing sheet so it can only get stricter. */
  cautions: ClientCaution[];
  /** The user must tick a box before Continue. */
  acknowledgement: boolean;
  canContinue: boolean;
}

const delegatedPrefix = '0xef0100';
/** A 7702 designator is exactly the prefix and a 20-byte address: 23 bytes. */
const delegatedLength = 2 + 23 * 2;

/** Every address the person has saved, sent to or owns, with the name to show for it. */
export function knownAddresses(
  context: Pick<RecipientContext, 'contacts' | 'recents' | 'own'>,
): KnownAddress[] {
  return [
    ...context.contacts.map((entry) => ({
      address: entry.address,
      label: entry.name,
      lastUsedAt: null,
    })),
    ...context.recents.map((entry) => ({
      address: entry.address,
      label:
        context.contacts.find((contact) => sameAddress(contact.address, entry.address))?.name ??
        entry.address,
      lastUsedAt: entry.lastUsedAt,
    })),
    ...context.own.map((entry) => ({
      address: entry.address,
      label: entry.name,
      lastUsedAt: null,
    })),
  ];
}

/** Ranks what is known about a recipient: blocked, then similar, name changed, contract, own, new, known. */
export function analyzeRecipient(address: Address, context: RecipientContext): RecipientAnalysis {
  const blocked = blockedReason(address, context.tokenContracts);
  if (blocked !== null) {
    return {
      status: { kind: 'blocked', reason: blocked },
      cautions: [],
      acknowledgement: false,
      canContinue: false,
    };
  }

  const cautions: ClientCaution[] = [];
  const known = knownAddresses(context);
  const mismatch = context.clipboardMismatch;
  if (mismatch !== null) cautions.push('clipboard_mismatch');
  const lookalike = findLookalike(address, known, context.now);
  if (lookalike !== null) cautions.push('address_lookalike');

  const previousName = context.ens?.previous ?? null;
  const ensName = context.ens?.name ?? null;
  const nameChanged = previousName !== null && !sameAddress(previousName, address);
  if (nameChanged) cautions.push('recipient_name_changed');

  const code = context.code.kind === 'unavailable' ? '0x' : context.code.value;
  if (context.code.kind === 'disagree') cautions.push('sources_disagree');
  const delegated =
    code.length === delegatedLength && code.toLowerCase().startsWith(delegatedPrefix);
  const isContract = code !== '0x' && !delegated;
  if (isContract) cautions.push('recipient_is_contract');
  if (delegated) cautions.push('recipient_delegated');

  const own = context.own.find((entry) => sameAddress(entry.address, address));
  const contact = context.contacts.find((entry) => sameAddress(entry.address, address));
  const recent = context.recents.find((entry) => sameAddress(entry.address, address));

  let status: RecipientStatus;
  if (mismatch !== null) status = { kind: 'clipboard-mismatch', copied: mismatch };
  else if (lookalike !== null) status = { kind: 'similar', of: lookalike };
  else if (nameChanged && ensName !== null) {
    status = {
      kind: 'ens-changed',
      name: ensName,
      previous: previousName,
      current: address,
    };
  } else if (own?.role === 'vault') {
    // A vault is a Safe, so it has code; naming it beats calling it a contract, and the
    // contract caution still reaches the signing sheet.
    status = { kind: 'own', name: own.name, role: own.role };
  } else if (isContract) status = { kind: 'contract' };
  else if (delegated) status = { kind: 'delegated' };
  else if (own !== undefined) status = { kind: 'own', name: own.name, role: own.role };
  else if (contact !== undefined || recent !== undefined) {
    status = { kind: 'known', name: contact?.name ?? 'Sent before', times: recent?.count ?? 0 };
  } else status = { kind: 'new' };

  return {
    status,
    cautions,
    acknowledgement: lookalike !== null || mismatch !== null,
    // Fail closed: without the code of two sources the app cannot say it is a person.
    canContinue: context.code.kind !== 'unavailable',
  };
}

/**
 * Whether typed text can still turn into an address. A prefix such as "0x12" is on its way and
 * must not be called wrong; only text with characters no address has, or too long a one, is.
 */
export function canStillBecomeAddress(text: string): boolean {
  const typed = text.trim();
  if (typed.length > 42) return false;
  return typed.length <= 5 || /^0x[0-9a-fA-F]*$/u.test(typed);
}

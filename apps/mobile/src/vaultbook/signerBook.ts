import { getAddress } from 'viem';

import type { BookPairing, BookVault, PairingBook } from '../../modules/signer';
import type { VaultConfig } from '../vaults/types';
import type * as shape from './types';

/** The pairing id the screens use for a vault: the transcript in lower case hex. */
export function normalId(id: string): string {
  return id.replace(/^0x/, '').toLowerCase();
}

function idBytes(id: string): Uint8Array | null {
  const text = normalId(id);
  if (!/^(?:[0-9a-f]{2})+$/.test(text)) return null;
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16));
}

function decimal(value: string): bigint | null {
  return /^\d+$/.test(value) ? BigInt(value) : null;
}

function pairingShape(pairing: BookPairing): shape.BookPairing | null {
  const id = idBytes(pairing.id);
  const createdAt = decimal(pairing.createdAt);
  if (id === null || createdAt === null) return null;
  return {
    id,
    role: pairing.role,
    own: pairing.own,
    peer: pairing.peer,
    peerLabel: pairing.peerLabel,
    ownerName: pairing.ownerName,
    cooldownSecs: BigInt(pairing.cooldownSecs),
    createdAt,
    restored: pairing.restored,
  };
}

function vaultShape(entry: BookVault): shape.BookVault | null {
  const pairing = idBytes(entry.pairingId);
  const chainId = decimal(entry.vault.chainId);
  if (pairing === null || chainId === null) return null;
  return {
    pairing,
    role: entry.role,
    state: entry.state,
    vault: { chainId, safe: entry.vault.safe, delay: entry.vault.delay },
    legacyKey: entry.legacyKey,
  };
}

function present<T>(items: readonly (T | null)[]): T[] {
  return items.filter((item): item is T => item !== null);
}

/**
 * The signer's book as the vault mapping reads it. An entry whose id or numbers do not parse is
 * left out rather than failing the whole list: the signer wrote it, so this only guards the shape.
 */
export function toBookView(book: PairingBook): shape.BookView {
  return {
    pairings: present(book.pairings.map(pairingShape)),
    vaults: present(book.vaults.map(vaultShape)),
    successors: [],
  };
}

export interface HeldVault {
  vault: BookVault;
  pairing: BookPairing;
}

/** The vault with this id and the pairing that holds it, or null when the book has neither. */
export function vaultAt(book: PairingBook, id: string): HeldVault | null {
  const wanted = normalId(id);
  const vault = book.vaults.find((entry) => normalId(entry.pairingId) === wanted);
  const pairing = book.pairings.find((entry) => normalId(entry.id) === wanted);
  return vault === undefined || pairing === undefined ? null : { vault, pairing };
}

/** The vault as the chain checks and the guardian and owner flows need it. */
export function vaultConfigOf(entry: BookVault, pairing: BookPairing): VaultConfig {
  return {
    chainId: Number(entry.vault.chainId),
    safe: getAddress(entry.vault.safe),
    delay: getAddress(entry.vault.delay),
    canceller: getAddress(entry.vault.canceller),
    owner: getAddress(entry.vault.owner),
    guardian: getAddress(entry.vault.guardian),
    cooldownSecs: pairing.cooldownSecs,
    expirationSecs: pairing.expirationSecs,
  };
}

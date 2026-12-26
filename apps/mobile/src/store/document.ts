import { autoLockChoices, defaultSettings, type WalletSettings } from '../wallet/settings';
import { emptyPersona, type PersonaData } from './persona';

/** What the native sealed store holds for one persona: its data and the shared settings. */
export interface SessionDocument {
  persona: PersonaData;
  settings: WalletSettings;
}

export class DocumentError extends Error {
  constructor() {
    super('The stored wallet data could not be read.');
    this.name = 'DocumentError';
  }
}

const version = 1;
const bigintTag = '$bigint';

// JSON has no bigint, and amounts must never pass through a float.
function replacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? { [bigintTag]: value.toString() } : value;
}

function reviver(_key: string, value: unknown): unknown {
  if (typeof value === 'object' && value !== null && bigintTag in value) {
    const digits = (value as Record<string, unknown>)[bigintTag];
    if (typeof digits === 'string' && /^\d+$/.test(digits)) return BigInt(digits);
    throw new DocumentError();
  }
  return value;
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

function base64ToUtf8(encoded: string): string {
  const binary = atob(encoded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

export function encodeDocument(document: SessionDocument): string {
  return utf8ToBase64(JSON.stringify({ v: version, ...document }, replacer));
}

type Shape = 'array' | 'object' | 'boolean' | 'string' | 'number';

function shapeOf(value: unknown): Shape | 'other' {
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'object' && value !== null) return 'object';
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  return 'other';
}

const isSerial = (value: unknown): boolean =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 0xffffffff;

function isVaultRef(value: unknown): boolean {
  if (shapeOf(value) !== 'object') return false;
  const { chainId, safe } = value as Record<string, unknown>;
  return Number.isInteger(chainId) && typeof safe === 'string' && /^0x[0-9a-fA-F]{40}$/.test(safe);
}

function isSelectionData(value: unknown): boolean {
  if (shapeOf(value) !== 'object') return false;
  const { selection, lastWallet, lastSigning } = value as Record<string, unknown>;
  if (!isSerial(lastWallet) || !isSerial(lastSigning) || shapeOf(selection) !== 'object')
    return false;
  const { kind, id, vault } = selection as Record<string, unknown>;
  if (kind === 'wallet') return isSerial(id);
  return kind === 'vault' && isVaultRef(vault);
}

/** The wallet fields have no default of their own shape, so what a stored document holds is checked here. */
function checkWalletFields(persona: PersonaData): void {
  const { walletSelection, guardianNoticeSeen, restoreNote } = persona;
  if (walletSelection !== null && !isSelectionData(walletSelection)) throw new DocumentError();
  if (!guardianNoticeSeen.every(isSerial)) throw new DocumentError();
  const notes: readonly (string | null)[] = [null, 'pending', 'seen'];
  if (!notes.includes(restoreNote)) throw new DocumentError();
  // A contact saved before notes existed has none, which is fine; a note that is not text is not.
  for (const contact of persona.contacts) {
    if (shapeOf(contact) !== 'object') throw new DocumentError();
    const { note } = contact as { note?: unknown };
    if (note !== undefined && typeof note !== 'string') throw new DocumentError();
  }
}

/** Overlays the stored keys on the defaults, refusing a key whose kind differs from the default. */
function overlay<T extends object>(defaults: T, stored: unknown): T {
  const known = new Map(Object.entries(defaults));
  if (stored === undefined) return defaults;
  if (shapeOf(stored) !== 'object') throw new DocumentError();
  const result: Record<string, unknown> = Object.fromEntries(known);
  for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
    if (!known.has(key)) continue;
    // A default of null stands for a field that is absent until it is set; its own reader checks what is there.
    if (known.get(key) !== null && shapeOf(value) !== shapeOf(known.get(key))) {
      throw new DocumentError();
    }
    result[key] = value;
  }
  return result as T;
}

// The core seals a CBOR empty map (0xa0) into the stores it creates; no JSON document exists
// until the app first saves one.
const nativeEmptyStore = 'oA==';

export function decodeDocument(encoded: string): SessionDocument {
  if (encoded === '' || encoded === nativeEmptyStore) {
    return { persona: emptyPersona, settings: defaultSettings };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(base64ToUtf8(encoded), reviver);
  } catch {
    throw new DocumentError();
  }
  if (shapeOf(parsed) !== 'object') throw new DocumentError();
  const { v, persona, settings } = parsed as Record<string, unknown>;
  if (v !== version) throw new DocumentError();

  const readSettings = overlay(defaultSettings, settings);
  if (!autoLockChoices.includes(readSettings.autoLock)) throw new DocumentError();
  const modes: readonly string[] = ['testnet', 'mainnet'];
  if (!modes.includes(readSettings.mode)) {
    throw new DocumentError();
  }
  const readPersona = overlay(emptyPersona, persona);
  checkWalletFields(readPersona);
  return { persona: readPersona, settings: readSettings };
}

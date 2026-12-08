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

/** Overlays the stored keys on the defaults, refusing a key whose kind differs from the default. */
function overlay<T extends object>(defaults: T, stored: unknown): T {
  const known = new Map(Object.entries(defaults));
  if (stored === undefined) return defaults;
  if (shapeOf(stored) !== 'object') throw new DocumentError();
  const result: Record<string, unknown> = Object.fromEntries(known);
  for (const [key, value] of Object.entries(stored as Record<string, unknown>)) {
    if (!known.has(key)) continue;
    if (shapeOf(value) !== shapeOf(known.get(key))) {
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
  return { persona: overlay(emptyPersona, persona), settings: readSettings };
}

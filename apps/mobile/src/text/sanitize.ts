export interface Sanitized {
  text: string;
  /** True when an invisible or directional character was made visible. */
  revealed: boolean;
  truncated: boolean;
}

const symbolLimit = 12;
const nameLimit = 32;

// C0 and C1 controls, bidi marks, overrides and isolates, zero-width characters and the BOM.
const hidden = /[\p{Cc}\u061c\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u;
const hiddenGlobal = new RegExp(hidden.source, 'gu');

function reveal(char: string): string {
  const code = char.codePointAt(0) ?? 0;
  return `\u27e8U+${code.toString(16).toUpperCase().padStart(4, '0')}\u27e9`;
}

// A revealed token counts as one cluster; so does a base letter with its combining marks.
function clusters(text: string): string[] {
  const out: string[] = [];
  for (const piece of text.match(/\u27e8U\+[0-9A-F]{4,6}\u27e9|\P{M}\p{M}*|\p{M}+/gu) ?? []) {
    out.push(piece);
  }
  return out;
}

/** Sanitises text to at most `limit` clusters. Names and symbols have fixed limits of their own. */
export function sanitizeLimited(raw: string, limit: number): Sanitized {
  const normalised = raw.normalize('NFC');
  const revealed = hidden.test(normalised);
  const visible = normalised.replace(hiddenGlobal, reveal);
  const parts = clusters(visible);
  if (parts.length <= limit) return { text: visible, revealed, truncated: false };
  return { text: `${parts.slice(0, limit).join('')}\u2026`, revealed, truncated: true };
}

/** Token symbols: at most 12 clusters. Hidden characters become visible tokens; nothing is linked. */
export function sanitizeSymbol(raw: string): Sanitized {
  return sanitizeLimited(raw, symbolLimit);
}

/** Token and contact names: at most 32 clusters. */
export function sanitizeName(raw: string): Sanitized {
  return sanitizeLimited(raw, nameLimit);
}

// A deliberately small slice of the Unicode confusables table: the letters scammers actually
// swap into token symbols. Keys are lowercase after NFKD, values are the Latin skeleton.
const confusables: Readonly<Record<string, string>> = {
  '\u0430': 'a',
  '\u0435': 'e',
  '\u043e': 'o',
  '\u0440': 'p',
  '\u0441': 'c',
  '\u0445': 'x',
  '\u0443': 'y',
  '\u0456': 'i',
  '\u0458': 'j',
  '\u0455': 's',
  '\u04cf': 'l',
  '\u0501': 'd',
  '\u03bf': 'o',
  '\u03bd': 'v',
  '\u03c1': 'p',
  '\u03b9': 'i',
  '\u03b1': 'a',
  '\u03ba': 'k',
  '\u0131': 'i',
  '\u0261': 'g',
  '\u2113': 'l',
  '0': 'o',
  '1': 'l',
  '|': 'l',
  i: 'l',
};

/** Reduces a name to a form where lookalike characters collide, for matching against lists. */
export function confusableSkeleton(raw: string): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(hiddenGlobal, '')
    .replace(/\p{M}/gu, '')
    .replace(/I/g, 'l')
    .toLowerCase();
  let out = '';
  for (const char of cleaned) out += confusables[char] ?? char;
  return out.replace(/rn/g, 'm').replace(/\s+/g, '');
}

const topLevelDomains = [
  'com',
  'net',
  'org',
  'io',
  'xyz',
  'app',
  'finance',
  'claims',
  'link',
  'info',
  'co',
  'me',
  'cc',
  'gg',
  'site',
  'online',
  'top',
  'vip',
  'club',
  'fun',
  'live',
  'eth',
  'cash',
  'money',
  'win',
  'bid',
  'click',
  'shop',
  'tech',
  'store',
  'pro',
  'ltd',
  'to',
  'ly',
  'sh',
];
const urlLike = new RegExp(`://|www\\.|\\.(?:${topLevelDomains.join('|')})(?![a-z])`, 'u');
const bait = /claim|reward|visit|airdrop/u;

/** URL-like text or a bait word. Matched after invisible characters are stripped. */
export function looksLikeSpam(raw: string): boolean {
  const flat = raw.normalize('NFKC').replace(hiddenGlobal, '').toLowerCase();
  return urlLike.test(flat) || bait.test(flat);
}

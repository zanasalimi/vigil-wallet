export interface Origin {
  scheme: 'https' | 'http';
  host: string;
}

const maxHostLength = 253;
const originPattern = /^(https?):\/\/(?:[^/?#@]*@)?([^/?#:]+)(?::\d{1,5})?(?:[/?#]|$)/i;
// Characters that may never appear in a host we are willing to show or compare.
const forbiddenHostChars = /[\s<>"'`\\]/;

function hasControlCharacter(text: string): boolean {
  return Array.from(text).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code < 0x20 || code === 0x7f;
  });
}

/** The scheme and lowercase host of a dapp URL, or null when it is not a plain web origin. */
export function hostOf(url: string): Origin | null {
  const match = originPattern.exec(url);
  if (match === null) return null;
  const [, scheme, rawHost] = match;
  if (scheme === undefined || rawHost === undefined) return null;
  const host = rawHost.toLowerCase();
  if (host.length === 0 || host.length > maxHostLength || host.endsWith('.')) return null;
  if (forbiddenHostChars.test(host) || hasControlCharacter(host)) return null;
  return { scheme: scheme.toLowerCase() === 'https' ? 'https' : 'http', host };
}

/** The host and each parent above it that still has two labels, longest first. */
export function domainChain(host: string): string[] {
  const labels = host.split('.');
  const chain: string[] = [];
  for (let start = 0; start <= labels.length - 2; start += 1) {
    chain.push(labels.slice(start).join('.'));
  }
  return chain.length === 0 ? [host] : chain;
}

// A short list rather than the full public suffix list: it only decides which part of the
// host is emphasised on screen, never whether a domain is trusted.
const twoPartSuffixes = new Set([
  'co.uk',
  'org.uk',
  'com.au',
  'co.jp',
  'com.br',
  'co.in',
  'com.tr',
]);

export function registrableDomain(host: string): string {
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const suffix = labels.slice(-2).join('.');
  return twoPartSuffixes.has(suffix) ? labels.slice(-3).join('.') : suffix;
}

export function isIdnHost(host: string): boolean {
  return (
    host.split('.').some((label) => label.startsWith('xn--')) ||
    Array.from(host).some((character) => (character.codePointAt(0) ?? 0) > 0x7f)
  );
}

// Letters from other scripts and digits that are drawn like a Latin letter. Not the full
// Unicode confusables table: it covers what shows up in wallet phishing in practice.
const lookAlikes: Readonly<Record<string, string>> = {
  а: 'a',
  е: 'e',
  о: 'o',
  р: 'p',
  с: 'c',
  х: 'x',
  у: 'y',
  і: 'i',
  ј: 'j',
  ѕ: 's',
  ԁ: 'd',
  һ: 'h',
  ɡ: 'g',
  ο: 'o',
  ν: 'v',
  α: 'a',
  ι: 'i',
  ꞵ: 'b',
  ӏ: 'l',
  '0': 'o',
  '5': 's',
};

/** Folds look-alike characters together so visually equal names compare equal. */
export function skeleton(text: string, oneAs: 'i' | 'l' = 'l'): string {
  let folded = '';
  for (const char of text.normalize('NFKD').toLowerCase()) {
    folded += char === '1' ? oneAs : (lookAlikes[char] ?? char);
  }
  return folded.replace(/\p{M}/gu, '').replace(/[\s\-_.]/g, '');
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
    }
    previous = current;
  }
  return previous[b.length] ?? 0;
}

const maxLookalikeDistance = 2;
// Names this short are within two edits of too many unrelated domains to say anything.
const minLookalikeLabelLength = 5;

/** The known dapp domain this host imitates, or null. Equal domains and subdomains are not imitations. */
export function findLookalike(host: string, knownDomains: readonly string[]): string | null {
  const registrable = registrableDomain(host);
  for (const known of knownDomains) {
    if (host === known || host.endsWith(`.${known}`)) continue;
    const label = (known.split('.')[0] ?? '').length;
    if (label < minLookalikeLabelLength) continue;
    const candidate = skeleton(registrable);
    const target = skeleton(known);
    if (candidate === target || editDistance(candidate, target) <= maxLookalikeDistance) {
      return known;
    }
  }
  return null;
}

// Each reserved phrase may be used only by the domains listed for it. "vigil" has none.
const reservedNames: readonly { phrase: string; owners: readonly string[] }[] = [
  { phrase: 'vigil', owners: [] },
  { phrase: 'walletconnect', owners: ['walletconnect.com', 'walletconnect.org', 'reown.com'] },
  { phrase: 'walletsupport', owners: [] },
  { phrase: 'supportteam', owners: [] },
  { phrase: 'securityteam', owners: [] },
  { phrase: 'metamasksupport', owners: [] },
];

/** True when a dapp calls itself something only Vigil or WalletConnect may be called. */
export function matchesReservedName(name: string, host: string): boolean {
  // A "1" in a name could stand for an "i" or an "l"; check both readings.
  const readings = [skeleton(name, 'i'), skeleton(name, 'l')];
  return reservedNames.some(
    ({ phrase, owners }) =>
      readings.some((reading) => reading.includes(phrase)) &&
      !owners.some((owner) => host === owner || host.endsWith(`.${owner}`)),
  );
}

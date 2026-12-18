export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

const plural = (count: number, unit: string): string =>
  `${String(count)} ${unit}${count === 1 ? '' : 's'} ago`;

/** How long ago something was, in the words the design uses: "2 days ago", "3 weeks ago". */
export function agoWords(unixSeconds: number, nowSeconds: number): string {
  const elapsed = Math.max(0, nowSeconds - unixSeconds);
  if (elapsed < 60) return 'just now';
  if (elapsed < 3600) return `${String(Math.floor(elapsed / 60))} min ago`;
  if (elapsed < 86_400) return plural(Math.floor(elapsed / 3600), 'hour');
  const days = Math.floor(elapsed / 86_400);
  if (days < 14) return plural(days, 'day');
  if (days < 60) return plural(Math.floor(days / 7), 'week');
  return plural(Math.floor(days / 30), 'month');
}

const base = 36;
const tMin = 1;
const tMax = 26;
const skew = 38;
const damp = 700;
const initialBias = 72;
const initialN = 128;

function adapt(delta: number, points: number, first: boolean): number {
  let scaled = first ? Math.floor(delta / damp) : delta >> 1;
  scaled += Math.floor(scaled / points);
  let k = 0;
  while (scaled > ((base - tMin) * tMax) >> 1) {
    scaled = Math.floor(scaled / (base - tMin));
    k += base;
  }
  return k + Math.floor(((base - tMin + 1) * scaled) / (scaled + skew));
}

function digitValue(code: number): number {
  if (code >= 48 && code <= 57) return code - 22;
  if (code >= 97 && code <= 122) return code - 97;
  return base;
}

/** RFC 3492 decoding of one label body. Returns null for anything malformed. */
function decodePunycode(input: string): string | null {
  const delimiter = input.lastIndexOf('-');
  const output: number[] = Array.from(input.slice(0, Math.max(0, delimiter)), (c) =>
    c.charCodeAt(0),
  );
  let n = initialN;
  let bias = initialBias;
  let i = 0;
  let index = delimiter > 0 ? delimiter + 1 : 0;
  while (index < input.length) {
    const previous = i;
    let weight = 1;
    for (let k = base; ; k += base) {
      if (index >= input.length) return null;
      const digit = digitValue(input.charCodeAt(index));
      index += 1;
      if (digit >= base) return null;
      i += digit * weight;
      const t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
      if (digit < t) break;
      weight *= base - t;
    }
    const length = output.length + 1;
    bias = adapt(i - previous, length, previous === 0);
    n += Math.floor(i / length);
    i %= length;
    if (n > 0x10ffff) return null;
    output.splice(i, 0, n);
    i += 1;
  }
  return String.fromCodePoint(...output);
}

/** The Unicode form of a host, for the "its letters look like" line. */
export function unicodeHost(host: string): string {
  const labels = host.split('.').map((label) => {
    if (!label.startsWith('xn--')) return label;
    return decodePunycode(label.slice(4)) ?? null;
  });
  return labels.some((label) => label === null) ? host : labels.join('.');
}

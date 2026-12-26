/** Real minus sign, used for every negative amount and percentage (design-system foundations). */
export const minus = '−';

const listDecimalPlaces = 4;
const feeDecimalPlaces = 7;
const maxDecimals = 36;
const e18 = 10n ** 18n;
const centUnit = e18 / 100n;

export type ParseResult =
  | { readonly ok: true; readonly value: bigint }
  | { readonly ok: false; readonly reason: 'invalid' | 'too-many-decimals' };

/** The token's `decimals()` is trusted only inside 0 to 36; anything else makes amounts unreadable. */
export function isReadableDecimals(decimals: number): boolean {
  return Number.isInteger(decimals) && decimals >= 0 && decimals <= maxDecimals;
}

/** Inserts a comma between every group of three digits of a non-negative integer string. */
export function groupDigits(digits: string): string {
  let out = '';
  for (let end = digits.length; end > 0; end -= 3) {
    const piece = digits.slice(Math.max(0, end - 3), end);
    out = out === '' ? piece : `${piece},${out}`;
  }
  return out;
}

/** Text typed by the user to base units. Plain ASCII digits and one point only. */
export function parseUnits(text: string, decimals: number): ParseResult {
  if (!isReadableDecimals(decimals)) return { ok: false, reason: 'invalid' };
  const match = /^([0-9]*)(?:\.([0-9]*))?$/.exec(text);
  if (match === null) return { ok: false, reason: 'invalid' };
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  if (whole === '' && fraction === '') return { ok: false, reason: 'invalid' };
  // The count is of typed digits, so the user sees the limit even when the extras are zeros.
  if (fraction.length > decimals) return { ok: false, reason: 'too-many-decimals' };
  return {
    ok: true,
    value: BigInt(`${whole === '' ? '0' : whole}${fraction.padEnd(decimals, '0')}`),
  };
}

function withSign(negative: boolean, text: string): string {
  return negative ? `${minus}${text}` : text;
}

function magnitudeOf(value: bigint): { negative: boolean; magnitude: bigint } {
  return value < 0n ? { negative: true, magnitude: -value } : { negative: false, magnitude: value };
}

/** Full precision of the token's decimals, trailing zeros stripped (review and details). */
export function formatTokenDetail(value: bigint, decimals: number): string {
  const { negative, magnitude } = magnitudeOf(value);
  const unit = 10n ** BigInt(decimals);
  const tail = (magnitude % unit).toString().padStart(decimals, '0').replace(/0+$/, '');
  const head = groupDigits((magnitude / unit).toString());
  return withSign(negative, tail === '' ? head : `${head}.${tail}`);
}

/**
 * A fee at the precision the design shows (seven places), rounded up: a ceiling that reads lower
 * than what it can cost would understate what the person agrees to pay.
 */
export function formatFeeCeiling(value: bigint, decimals: number): string {
  const { negative, magnitude } = magnitudeOf(value);
  const kept = Math.min(decimals, feeDecimalPlaces);
  const step = 10n ** BigInt(decimals - kept);
  const shown = (magnitude + step - 1n) / step;
  const scale = 10n ** BigInt(kept);
  const tail = (shown % scale).toString().padStart(kept, '0').replace(/0+$/, '');
  const head = groupDigits((shown / scale).toString());
  return withSign(negative, tail === '' ? head : `${head}.${tail}`);
}

/** Always four decimal places, rounded down, for a balance shown beside an amount pad. */
export function formatTokenFixed(value: bigint, decimals: number): string {
  const { negative, magnitude } = magnitudeOf(value);
  const kept = Math.min(decimals, listDecimalPlaces);
  const shown = magnitude / 10n ** BigInt(decimals - kept);
  const scale = 10n ** BigInt(kept);
  const head = groupDigits((shown / scale).toString());
  const tail = (shown % scale).toString().padStart(kept, '0').padEnd(listDecimalPlaces, '0');
  return withSign(negative, `${head}.${tail}`);
}

/** Lists: four decimal places rounded down, so a balance is never shown above what is owned. */
export function formatTokenList(value: bigint, decimals: number): string {
  const { negative, magnitude } = magnitudeOf(value);
  // Truncate to the display precision; a token with fewer decimals is already exact.
  const kept = Math.min(decimals, listDecimalPlaces);
  const shown = magnitude / 10n ** BigInt(decimals - kept);
  const scale = 10n ** BigInt(kept);
  if (shown === 0n && magnitude !== 0n) {
    return withSign(negative, `< 0.${'0'.repeat(listDecimalPlaces - 1)}1`);
  }
  const tail = (shown % scale).toString().padStart(kept, '0').replace(/0+$/, '');
  const head = groupDigits((shown / scale).toString());
  return withSign(negative, tail === '' ? head : `${head}.${tail}`);
}

const stablecoins = new Set([
  'USDC',
  'USDT',
  'DAI',
  'USDS',
  'PYUSD',
  'FDUSD',
  'USDE',
  'USD1',
  'GUSD',
  'TUSD',
  'LUSD',
  'USDBC',
]);

/** A coin shows four places and a stablecoin two, the same wherever its balance appears. */
export function balancePlaces(symbol: string): number {
  return stablecoins.has(symbol.toUpperCase()) ? 2 : listDecimalPlaces;
}

/**
 * The one way a balance is written: fixed places per asset, rounded down so it never reads above what
 * is owned, commas between thousands. Callers add the unit.
 */
export function formatBalance(value: bigint, decimals: number, symbol: string): string {
  const { negative, magnitude } = magnitudeOf(value);
  const places = balancePlaces(symbol);
  const kept = Math.min(decimals, places);
  const shown = magnitude / 10n ** BigInt(decimals - kept);
  if (shown === 0n && magnitude !== 0n) {
    return withSign(negative, `< 0.${'0'.repeat(places - 1)}1`);
  }
  const scale = 10n ** BigInt(kept);
  const head = groupDigits((shown / scale).toString());
  const tail = (shown % scale).toString().padStart(kept, '0').padEnd(places, '0');
  return withSign(negative, `${head}.${tail}`);
}

/** USD value (scaled by 1e18) of a token balance at a price scaled by 1e18, rounded down. */
export function fiatValueE18(balance: bigint, decimals: number, usdE18: bigint): bigint {
  return (balance * usdE18) / 10n ** BigInt(decimals);
}

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

function dollarsAndCents(cents: bigint): string {
  return `$${groupDigits((cents / 100n).toString())}.${(cents % 100n).toString().padStart(2, '0')}`;
}

/** Cents, half up, with separators and a `$` prefix. Non-zero amounts under half a cent are marked. */
export function formatFiat(usdE18: bigint): string {
  const { negative, magnitude } = magnitudeOf(usdE18);
  const cents = roundHalfUp(magnitude, centUnit);
  if (cents === 0n && magnitude !== 0n) return withSign(negative, '< $0.01');
  return withSign(negative, dollarsAndCents(cents));
}

/**
 * A fee in dollars. Fees run well under a cent, so from there down it shows thousandths
 * ("$0.003") instead of the "< $0.01" that would hide the difference between fees.
 */
export function formatFeeFiat(usdE18: bigint): string {
  const { negative, magnitude } = magnitudeOf(usdE18);
  if (magnitude >= centUnit) return formatFiat(usdE18);
  const thousandths = roundHalfUp(magnitude, e18 / 1000n);
  if (thousandths >= 10n) return withSign(negative, '$0.01');
  if (thousandths === 0n) return magnitude === 0n ? '$0.00' : '< $0.001';
  return withSign(negative, `$0.${thousandths.toString().padStart(3, '0')}`);
}

/** A unit price: two decimals from one dollar up, four significant digits below. */
export function formatPrice(usdE18: bigint): string {
  if (usdE18 >= e18) return dollarsAndCents(roundHalfUp(usdE18, centUnit));
  if (usdE18 <= 0n) return '$0.00';
  const digits = usdE18.toString();
  const leadingZeros = 18 - digits.length;
  const kept = BigInt(digits.slice(0, 4).padEnd(4, '0'));
  const carry = digits.length > 4 && digits.charCodeAt(4) >= 53 ? 1n : 0n;
  let significant = (kept + carry).toString();
  let zeros = leadingZeros;
  if (significant.length > 4) {
    // 9999 rounded up became 10000, which is one more place to the left.
    significant = significant.slice(0, 4);
    zeros -= 1;
  }
  if (zeros < 0) return dollarsAndCents(100n);
  return `$0.${'0'.repeat(zeros)}${significant}`.replace(/(\.\d*?)0+$/, '$1');
}

/** Change between two prices as a signed percentage with two decimals. */
export function formatPercent(now: bigint, before: bigint): string {
  if (before <= 0n) return '0.00%';
  const delta = now - before;
  const { negative, magnitude } = magnitudeOf(delta);
  const basisPoints = roundHalfUp(magnitude * 10000n, before);
  const text = `${groupDigits((basisPoints / 100n).toString())}.${(basisPoints % 100n).toString().padStart(2, '0')}%`;
  if (basisPoints === 0n) return text;
  return `${negative ? minus : '+'}${text}`;
}

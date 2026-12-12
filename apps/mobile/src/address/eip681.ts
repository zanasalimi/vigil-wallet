import { type Address } from 'viem';

import { parseRecipient } from './address';

export type PaymentCode =
  | {
      kind: 'payment';
      /** A checksummed address or an ENS name still to be resolved. */
      recipient: string;
      token?: Address;
      chainId?: number;
      value?: bigint;
      /** The code carried gas fields. Vigil sets fees itself, so they were dropped. */
      ignoredFees: boolean;
    }
  | { kind: 'walletconnect'; uri: string }
  | { kind: 'rejected' };

const rejected: PaymentCode = { kind: 'rejected' };
const maxBytes = 2048;
const ignoredParameters = new Set(['gas', 'gaslimit', 'gasprice']);
const maxExponent = 78;

/** A decimal integer, optionally as `<digits>[.<digits>]e<digits>` when the result is exact. */
function parseInteger(text: string): bigint | null {
  const match = /^([0-9]+)(?:\.([0-9]+))?(?:[eE]([0-9]{1,2}))?$/.exec(text);
  if (match === null) return null;
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  const exponentText = match[3];
  if (exponentText === undefined) return fraction === '' ? BigInt(whole) : null;
  const exponent = Number(exponentText);
  if (exponent > maxExponent) return null;
  const digits = whole + fraction;
  const scale = exponent - fraction.length;
  if (scale >= 0) return BigInt(digits) * 10n ** BigInt(scale);
  // Fewer exponent places than fraction digits: exact only if the surplus digits are zeros.
  const surplus = digits.slice(scale);
  return /^0+$/.test(surplus) ? BigInt(digits.slice(0, scale)) : null;
}

function parseChainId(text: string): number | null {
  if (!/^[0-9]{1,10}$/.test(text)) return null;
  const id = Number(text);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function parseQuery(query: string, allowed: readonly string[]): Map<string, string> | null {
  const values = new Map<string, string>();
  if (query === '') return values;
  for (const pair of query.split('&')) {
    const at = pair.indexOf('=');
    if (at <= 0) return null;
    const key = pair.slice(0, at);
    const lowered = key.toLowerCase();
    const known = allowed.includes(key) || ignoredParameters.has(lowered);
    if (!known || values.has(key)) return null;
    values.set(key, pair.slice(at + 1));
  }
  return values;
}

function resolveTarget(target: string): string | null {
  const parsed = parseRecipient(target);
  if (parsed.kind === 'address') return parsed.address;
  if (parsed.kind === 'name' && /^[^\s/?&@#%:]+$/u.test(parsed.name)) return parsed.name;
  return null;
}

/**
 * Strict EIP-681 reader for QR codes and links. Only a plain address, a native payment and an
 * ERC-20 `transfer` are understood; anything else is rejected rather than interpreted.
 */
export function parsePaymentCode(raw: string): PaymentCode {
  const text = raw.trim();
  if (new TextEncoder().encode(text).length > maxBytes) return rejected;
  if (text.startsWith('wc:')) return { kind: 'walletconnect', uri: text };
  if (/^0x/i.test(text)) {
    const parsed = parseRecipient(text);
    return parsed.kind === 'address'
      ? { kind: 'payment', recipient: parsed.address, ignoredFees: false }
      : rejected;
  }
  if (!text.startsWith('ethereum:') || /[#%]/.test(text)) return rejected;

  let rest = text.slice('ethereum:'.length);
  if (rest.startsWith('pay-')) rest = rest.slice('pay-'.length);
  const queryAt = rest.indexOf('?');
  const path = queryAt === -1 ? rest : rest.slice(0, queryAt);
  const query = queryAt === -1 ? '' : rest.slice(queryAt + 1);

  const slashAt = path.indexOf('/');
  const targetAndChain = slashAt === -1 ? path : path.slice(0, slashAt);
  const fn = slashAt === -1 ? null : path.slice(slashAt + 1);

  const atAt = targetAndChain.indexOf('@');
  const target = atAt === -1 ? targetAndChain : targetAndChain.slice(0, atAt);
  let chainId: number | undefined;
  if (atAt !== -1) {
    const parsedChain = parseChainId(targetAndChain.slice(atAt + 1));
    if (parsedChain === null) return rejected;
    chainId = parsedChain;
  }

  const resolved = resolveTarget(target);
  if (resolved === null) return rejected;
  const base = chainId === undefined ? {} : { chainId };

  if (fn === null) {
    const params = parseQuery(query, ['value']);
    if (params === null) return rejected;
    const valueText = params.get('value');
    const value = valueText === undefined ? null : parseInteger(valueText);
    if (valueText !== undefined && value === null) return rejected;
    return {
      kind: 'payment',
      recipient: resolved,
      ...base,
      ...(value === null ? {} : { value }),
      ignoredFees: [...params.keys()].some((key) => key !== 'value'),
    };
  }

  if (fn !== 'transfer') return rejected;
  const tokenParsed = parseRecipient(target);
  if (tokenParsed.kind !== 'address') return rejected;
  const params = parseQuery(query, ['address', 'uint256']);
  const toText = params?.get('address');
  if (params === null || toText === undefined) return rejected;
  const to = resolveTarget(toText);
  if (to === null) return rejected;
  const amountText = params.get('uint256');
  const amount = amountText === undefined ? null : parseInteger(amountText);
  if (amountText !== undefined && amount === null) return rejected;
  return {
    kind: 'payment',
    recipient: to,
    token: tokenParsed.address,
    ...base,
    ...(amount === null ? {} : { value: amount }),
    ignoredFees: [...params.keys()].some((key) => key !== 'address' && key !== 'uint256'),
  };
}

/** The code a deposit screen shows: an address alone says nothing about which network it is for. */
export function depositCode(address: string, chainId: number): string {
  return `ethereum:${address}@${String(chainId)}`;
}

import { getAddress } from 'viem';

import { encodeLocator, parseLocator, locatorTtlSecs } from './locator';

const safe = '0x5aFE5aFE5aFE5aFE5aFE5aFE5aFE5aFE5aFEc0de';
const now = 1_800_000_000;
const chainId = 84532;

describe('locator', () => {
  it('round-trips the chain and the vault address', () => {
    const made = encodeLocator({ chainId, safe, now });
    const read = parseLocator(made.text, { chainId, now: now + 5 });
    expect(read).toEqual({
      ok: true,
      chainId,
      safe: getAddress(safe),
      expiresAt: now + locatorTtlSecs,
    });
  });

  it('shows an 8-character code in two groups of four', () => {
    expect(encodeLocator({ chainId, safe, now }).code).toMatch(/^[0-9A-Z]{4} [0-9A-Z]{4}$/);
  });

  it('refuses a code after it expires', () => {
    const made = encodeLocator({ chainId, safe, now });
    const read = parseLocator(made.text, { chainId, now: now + locatorTtlSecs });
    expect(read).toEqual({ ok: false, reason: 'expired' });
  });

  it('refuses a changed address, chain or expiry', () => {
    const made = encodeLocator({ chainId, safe, now });
    const other = '0x1111111111111111111111111111111111111111';
    const swapped = made.text.replace(safe, other);
    expect(parseLocator(swapped, { chainId, now })).toEqual({ ok: false, reason: 'forged' });
    const later = made.text.replace(String(now + locatorTtlSecs), String(now + 99_999));
    expect(parseLocator(later, { chainId, now })).toEqual({ ok: false, reason: 'forged' });
  });

  it('refuses a made-up check code', () => {
    const made = encodeLocator({ chainId, safe, now });
    const parts = made.text.split(':');
    parts[parts.length - 1] = '00000000';
    expect(parseLocator(parts.join(':'), { chainId, now })).toEqual({
      ok: false,
      reason: 'forged',
    });
  });

  it('refuses another network', () => {
    const made = encodeLocator({ chainId: 1, safe, now });
    expect(parseLocator(made.text, { chainId, now })).toEqual({
      ok: false,
      reason: 'wrong-network',
    });
  });

  it('refuses text that is not a locator', () => {
    for (const text of ['', 'hello', 'vgp1:1/1:abc', 'vigil-vault:2:84532:x:1:y']) {
      expect(parseLocator(text, { chainId, now })).toEqual({ ok: false, reason: 'malformed' });
    }
  });

  it('carries nothing but the chain, the address and the expiry', () => {
    const made = encodeLocator({ chainId, safe, now });
    expect(made.text.split(':')).toHaveLength(6);
  });
});

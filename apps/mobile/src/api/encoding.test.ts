import fc from 'fast-check';

import { base64, base64Url, fromHex, toHex } from './encoding';

describe('encoding', () => {
  it('encodes base64url without padding', () => {
    expect(base64Url(new Uint8Array([251, 255, 254]))).toBe('-__-');
    expect(base64Url(new Uint8Array([1]))).toBe('AQ');
    expect(base64Url(new Uint8Array([]))).toBe('');
  });

  it('encodes standard base64 with padding', () => {
    expect(base64(new Uint8Array([251, 255, 254]))).toBe('+//+');
    expect(base64(new Uint8Array([1]))).toBe('AQ==');
    expect(base64(new Uint8Array([1, 2]))).toBe('AQI=');
  });

  it('round-trips hex and matches the platform encoder for base64', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 64 }), (bytes) => {
        expect(fromHex(toHex(bytes))).toEqual(bytes);
        expect(base64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
        expect(base64Url(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
      }),
    );
  });

  it('rejects malformed hex', () => {
    expect(fromHex('abc')).toBeNull();
    expect(fromHex('zz')).toBeNull();
    expect(fromHex('0xab')).toBeNull();
  });
});

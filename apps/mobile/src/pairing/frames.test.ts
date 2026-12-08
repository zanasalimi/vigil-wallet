jest.mock('@vigil/core-ffi', () => ({
  frameEncode: jest.fn(),
  Frame: { VaultPlan: jest.fn((inner: unknown) => ({ tag: 'VaultPlan', inner })) },
}));

import * as ffi from '@vigil/core-ffi';

import { encodePlan } from './frames';

const encode = jest.mocked(ffi.frameEncode);
const salt = `0x${'ab'.repeat(32)}`;
const params = {
  chainId: '84532',
  owner: '0x3c9229289a6125f7fdf1885a77bb12c37a8d3b4a',
  guardian: '0x27b1fdb04752bbc536007a920d24acb045561c26',
  cooldownSecs: 172_800,
  salt,
};

describe('encodePlan', () => {
  it('hands the core the parameters and returns its text parts', () => {
    encode.mockReturnValue(['vgp1:1/1:AAAA']);
    expect(encodePlan(params)).toEqual(['vgp1:1/1:AAAA']);
    const frame = encode.mock.calls[0]?.[0] as unknown as {
      inner: { params: { chainId: bigint; salt: ArrayBuffer; cooldownSecs: number } };
    };
    expect(frame.inner.params.chainId).toBe(84532n);
    expect(frame.inner.params.cooldownSecs).toBe(172_800);
    expect(new Uint8Array(frame.inner.params.salt)).toHaveLength(32);
  });

  it('is null when the core refuses the frame', () => {
    encode.mockImplementation(() => {
      throw new Error('too large');
    });
    expect(encodePlan(params)).toBeNull();
  });

  it('is null for a salt that is not 32 bytes', () => {
    expect(encodePlan({ ...params, salt: '0x1234' })).toBeNull();
  });
});

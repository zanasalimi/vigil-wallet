jest.mock('@vigil/core-ffi', () => {
  class Chain {
    inner: unknown;
    constructor(inner: unknown) {
      this.inner = inner;
    }
  }
  class ChainIndependent {
    readonly marker = 'independent';
  }
  return { verifySignedResponse: jest.fn(), ResponseBinding: { Chain, ChainIndependent } };
});

import { ResponseBinding, verifySignedResponse } from '@vigil/core-ffi';

import { nativeProtection } from './nativeProtection';

const mockVerify = jest.mocked(verifySignedResponse);
const buffer = (...values: number[]) => new Uint8Array(values).buffer;

describe('nativeProtection', () => {
  beforeEach(() => {
    mockVerify.mockReset();
    mockVerify.mockReturnValue({ body: buffer(1) } as ReturnType<typeof verifySignedResponse>);
  });

  it('builds the core binding from the app binding', () => {
    const protection = nativeProtection();
    protection.verify(buffer(1), buffer(2), { kind: 'chain-independent' });
    protection.verify(buffer(1), buffer(2), { kind: 'chain', chainId: 8453n, minBlock: 9n });
    expect(mockVerify.mock.calls[0]?.[2]).toBeInstanceOf(ResponseBinding.ChainIndependent);
    const chain: unknown = mockVerify.mock.calls[1]?.[2];
    expect(chain).toBeInstanceOf(ResponseBinding.Chain);
    expect((chain as { inner: unknown }).inner).toEqual({ chainId: 8453n, minBlock: 9n });
  });

  it('reports request protection as missing while the core lacks it', () => {
    expect(() =>
      nativeProtection().canonicalRequest({
        origin: 'https://api.example',
        method: 'GET',
        path: '/',
        query: '',
        timestamp: 1n,
        body: buffer(),
      }),
    ).toThrow('request_protection_missing');
  });
});

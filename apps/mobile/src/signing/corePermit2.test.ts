jest.mock('@vigil/core-ffi', () => ({ permit2AllowanceReads: jest.fn() }));

import { permit2AllowanceReads } from '@vigil/core-ffi';

import { corePermit2Reads } from './corePermit2';

const mockReads = jest.mocked(permit2AllowanceReads);
const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const owner = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';

describe('corePermit2Reads', () => {
  beforeEach(() => {
    mockReads.mockReset();
  });

  it('hands the core the exact JSON bytes and returns its reads with checksummed addresses', () => {
    mockReads.mockReturnValue([
      {
        token: token.toLowerCase(),
        spender: spender.toLowerCase(),
        to: '0x000000000022D473030F116dDEE9F6B43aC78BA3',
        data: new Uint8Array([0x92, 0x7d, 0xa1, 0x05]).buffer,
      },
    ]);
    expect(corePermit2Reads('{"a":1}', 84532, owner)).toEqual([
      { token, spender, data: '0x927da105' },
    ]);
    const [body, chain, who] = mockReads.mock.calls[0] ?? [];
    expect(new TextDecoder().decode(body)).toBe('{"a":1}');
    expect([chain, who]).toEqual([84532n, owner]);
  });

  it('is null when the core cannot read the request', () => {
    mockReads.mockImplementation(() => {
      throw new Error('malformed');
    });
    expect(corePermit2Reads('x', 1, owner)).toBeNull();
  });
});

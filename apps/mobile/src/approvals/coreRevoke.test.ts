jest.mock('@vigil/core-ffi', () => {
  const make = (tag: string) => ({ new: (inner: unknown) => ({ tag, inner }) });
  return {
    RevokeTarget: {
      Erc20: make('Erc20'),
      Erc721Token: make('Erc721Token'),
      OperatorAll: make('OperatorAll'),
      Permit2: make('Permit2'),
    },
    revokeCall: jest.fn(),
    permit2InvalidateCall: jest.fn(),
    limitApproveCall: jest.fn(),
  };
});

import { limitApproveCall, permit2InvalidateCall, revokeCall } from '@vigil/core-ffi';

import { permit2 } from './confirm';
import { coreLimitBuilder, coreRevokeBuilder } from './coreRevoke';
import type { ApprovalRecord } from './types';

const mockRevoke = jest.mocked(revokeCall);
const mockInvalidate = jest.mocked(permit2InvalidateCall);
const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const record: ApprovalRecord = {
  token,
  spender,
  standard: 'erc20',
  amount: 1n,
  tokenId: null,
  blockNumber: 1n,
  approvedAtMs: null,
};

describe('coreRevokeBuilder', () => {
  beforeEach(() => {
    mockRevoke.mockReset();
    mockRevoke.mockReturnValue({ to: token, data: new Uint8Array([0x09, 0x5e]).buffer });
  });

  it('asks the core for the form that matches each standard', () => {
    const targets = (entry: ApprovalRecord) => {
      mockRevoke.mockClear();
      coreRevokeBuilder().build(entry);
      return mockRevoke.mock.calls[0]?.[0] as unknown;
    };
    expect(targets(record)).toEqual({ tag: 'Erc20', inner: { token, spender } });
    expect(targets({ ...record, standard: 'erc721', tokenId: 12n })).toEqual({
      tag: 'Erc721Token',
      inner: { token, tokenId: '12' },
    });
    expect(targets({ ...record, standard: 'erc721_all' })).toEqual({
      tag: 'OperatorAll',
      inner: { token, operator: spender },
    });
    expect(targets({ ...record, standard: 'erc1155_all' })).toEqual({
      tag: 'OperatorAll',
      inner: { token, operator: spender },
    });
    expect(targets({ ...record, standard: 'permit2' })).toEqual({
      tag: 'Permit2',
      inner: { permit2, token, spender },
    });
  });

  it('returns the core output as it is', () => {
    expect(coreRevokeBuilder().build(record)).toEqual({ to: token, data: '0x095e' });
  });

  it('returns null when the core refuses, and for an NFT row with no token id', () => {
    mockRevoke.mockImplementation(() => {
      throw new Error('refused');
    });
    expect(coreRevokeBuilder().build(record)).toBeNull();
    expect(coreRevokeBuilder().build({ ...record, standard: 'erc721', tokenId: null })).toBeNull();
  });
});

describe('invalidatePermits', () => {
  const permitRecord: ApprovalRecord = { ...record, standard: 'permit2' };

  beforeEach(() => {
    mockInvalidate.mockReset();
    mockInvalidate.mockReturnValue({ to: permit2, data: new Uint8Array([0x65, 0xd9]).buffer });
  });

  it('asks the core for the invalidation with the nonce the chain reported', () => {
    expect(coreRevokeBuilder().invalidatePermits(permitRecord, 41n)).toEqual({
      to: permit2,
      data: '0x65d9',
    });
    expect(mockInvalidate).toHaveBeenCalledWith(permit2, token, spender, '41');
  });

  it('has nothing to invalidate for any other standard', () => {
    expect(coreRevokeBuilder().invalidatePermits(record, 41n)).toBeNull();
    expect(mockInvalidate).not.toHaveBeenCalled();
  });

  it('returns null when the core refuses', () => {
    mockInvalidate.mockImplementation(() => {
      throw new Error('refused');
    });
    expect(coreRevokeBuilder().invalidatePermits(permitRecord, 41n)).toBeNull();
  });
});

describe('coreLimitBuilder', () => {
  const mockLimit = jest.mocked(limitApproveCall);

  beforeEach(() => {
    mockLimit.mockReset();
    mockLimit.mockReturnValue({ to: token, data: new Uint8Array([0x09, 0x5e]).buffer });
  });

  it('asks the core for the exact amount as a decimal string, with the decimals', () => {
    const call = coreLimitBuilder().build(1, record, 500_000_000n, 6);
    expect(mockLimit).toHaveBeenCalledWith(1n, token, spender, '500000000', 6);
    expect(call).toEqual({ to: token, data: '0x095e' });
  });

  it('leaves the decimals out when they are unknown', () => {
    coreLimitBuilder().build(1, record, 5n, null);
    expect(mockLimit).toHaveBeenCalledWith(1n, token, spender, '5', undefined);
  });

  it('is null when the core refuses, so the card says it could not', () => {
    mockLimit.mockImplementation(() => {
      throw new Error('malformed');
    });
    expect(coreLimitBuilder().build(1, record, 0n, 6)).toBeNull();
  });
});

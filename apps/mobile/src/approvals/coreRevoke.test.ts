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
  };
});

import { revokeCall } from '@vigil/core-ffi';

import { permit2 } from './confirm';
import { coreRevokeBuilder } from './coreRevoke';
import type { ApprovalRecord } from './types';

const mockRevoke = jest.mocked(revokeCall);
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

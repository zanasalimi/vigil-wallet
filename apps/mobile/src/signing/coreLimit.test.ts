import * as core from '@vigil/core-ffi';

import { coreIsBroadGrant, coreLimitApproval } from './coreLimit';

jest.mock('@vigil/core-ffi', () => ({ limitApproval: jest.fn(), isBroadGrant: jest.fn() }));

const limit = jest.mocked(core.limitApproval);
const broad = jest.mocked(core.isBroadGrant);

describe('coreLimitApproval', () => {
  it('passes the exact bytes, a decimal amount and the decimals to the core', () => {
    let seen: number[] = [];
    limit.mockImplementation((bytes) => {
      seen = Array.from(new Uint8Array(bytes));
      return new Uint8Array([2, 0xcc]).buffer;
    });
    expect(coreLimitApproval('0x02ab', 5_000_000n, 6)).toBe('0x02cc');
    expect(seen).toEqual([2, 0xab]);
    expect(limit).toHaveBeenCalledWith(expect.any(ArrayBuffer), '5000000', 6);
  });

  it('leaves the decimals out when they are unknown', () => {
    limit.mockReturnValue(new Uint8Array([2]).buffer);
    coreLimitApproval('0x02ab', 1n, null);
    expect(limit).toHaveBeenCalledWith(expect.any(ArrayBuffer), '1', undefined);
  });

  it('is null when the core refuses', () => {
    limit.mockImplementation(() => {
      throw new Error('malformed');
    });
    expect(coreLimitApproval('0x02ab', 1n, null)).toBeNull();
  });
});

describe('coreIsBroadGrant', () => {
  const token = '0x2222222222222222222222222222222222222222';

  it('asks the core with the chain, token, a decimal amount and the decimals', () => {
    broad.mockReturnValue(true);
    expect(coreIsBroadGrant(1, token, 10n ** 18n, 6)).toBe(true);
    expect(broad).toHaveBeenCalledWith(1n, token, '1000000000000000000', 6);
  });

  it('passes unknown decimals as absent', () => {
    broad.mockReturnValue(false);
    expect(coreIsBroadGrant(1, token, 1n, null)).toBe(false);
    expect(broad).toHaveBeenCalledWith(1n, token, '1', undefined);
  });

  it('is false when the core cannot tell, so no offer is made on a guess', () => {
    broad.mockImplementation(() => {
      throw new Error('malformed');
    });
    expect(coreIsBroadGrant(1, token, 1n, null)).toBe(false);
  });
});

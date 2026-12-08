import * as core from '@vigil/core-ffi';

import { coreLimitApproval } from './coreLimit';

jest.mock('@vigil/core-ffi', () => ({ limitApproval: jest.fn() }));

const limit = jest.mocked(core.limitApproval);

describe('coreLimitApproval', () => {
  it('passes the exact bytes and a decimal amount to the core', () => {
    let seen: number[] = [];
    limit.mockImplementation((bytes) => {
      seen = Array.from(new Uint8Array(bytes));
      return new Uint8Array([2, 0xcc]).buffer;
    });
    expect(coreLimitApproval('0x02ab', 5_000_000n)).toBe('0x02cc');
    expect(seen).toEqual([2, 0xab]);
    expect(limit).toHaveBeenCalledWith(expect.any(ArrayBuffer), '5000000');
  });

  it('is null when the core refuses', () => {
    limit.mockImplementation(() => {
      throw new Error('malformed');
    });
    expect(coreLimitApproval('0x02ab', 1n)).toBeNull();
  });
});

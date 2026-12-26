import { BaseError, encodeAbiParameters } from 'viem';

import { revertReason } from './refusal';

describe('revertReason', () => {
  it('is null for an error with no revert data', () => {
    expect(revertReason(new Error('boom'))).toBeNull();
  });

  it('shortens and sanitises long reasons to 120 characters', () => {
    const text = 'x'.repeat(300);
    const data = `0x08c379a0${encodeAbiParameters([{ type: 'string' }], [text]).slice(2)}` as const;
    const error = new BaseError('r', { cause: Object.assign(new Error('x'), { data }) });
    const reason = revertReason(error);
    expect(reason).toBe(`${'x'.repeat(120)}…`);
  });
});

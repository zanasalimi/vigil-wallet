import { encodeFunctionData, erc20Abi } from 'viem';

import { unlimitedFloor } from '../money/unlimited';
import { unlimitedApprove } from './approveCall';

const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const approve = (amount: bigint) =>
  encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] });

describe('unlimitedApprove', () => {
  it('recognises an approve of at least 2^128', () => {
    expect(unlimitedApprove({ to: token, value: 0n, data: approve(2n ** 256n - 1n) })).toEqual({
      token,
      spender,
      amount: 2n ** 256n - 1n,
    });
    expect(
      unlimitedApprove({ to: token, value: 0n, data: approve(unlimitedFloor) }),
    ).not.toBeNull();
  });

  it('ignores a limited approve, other calls, value and short data', () => {
    expect(
      unlimitedApprove({ to: token, value: 0n, data: approve(unlimitedFloor - 1n) }),
    ).toBeNull();
    expect(unlimitedApprove({ to: token, value: 1n, data: approve(2n ** 256n - 1n) })).toBeNull();
    expect(unlimitedApprove({ to: token, value: 0n, data: '0x' })).toBeNull();
    expect(unlimitedApprove({ to: token, value: 0n, data: '0x095ea7b3' })).toBeNull();
    const transfer = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [spender, 2n ** 256n - 1n],
    });
    expect(unlimitedApprove({ to: token, value: 0n, data: transfer })).toBeNull();
  });
});

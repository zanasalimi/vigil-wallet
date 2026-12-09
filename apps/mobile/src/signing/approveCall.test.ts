import { encodeFunctionData, erc20Abi } from 'viem';

import { approveOf } from './approveCall';

const token = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238';
const spender = '0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E';
const approve = (amount: bigint) =>
  encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] });

describe('approveOf', () => {
  it('reads the token, spender and amount of an ERC-20 approve whatever the amount', () => {
    for (const amount of [1n, 10n ** 18n, 2n ** 256n - 1n]) {
      expect(approveOf({ to: token, value: 0n, data: approve(amount) })).toEqual({
        token,
        spender,
        amount,
      });
    }
  });

  it('ignores other calls, value and short data', () => {
    expect(approveOf({ to: token, value: 1n, data: approve(1n) })).toBeNull();
    expect(approveOf({ to: token, value: 0n, data: '0x' })).toBeNull();
    expect(approveOf({ to: token, value: 0n, data: '0x095ea7b3' })).toBeNull();
    const transfer = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [spender, 1n],
    });
    expect(approveOf({ to: token, value: 0n, data: transfer })).toBeNull();
  });
});

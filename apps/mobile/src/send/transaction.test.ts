import { decodeFunctionData, erc20Abi, parseTransaction } from 'viem';

import { buildUnsignedTransaction, transferCall } from './transaction';

const recipient = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
const token = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

describe('transferCall', () => {
  it('sends native value straight to the recipient', () => {
    expect(transferCall({ recipient, amount: 5n, token: null })).toEqual({
      to: recipient,
      value: 5n,
      data: '0x',
    });
  });

  it('encodes an ERC-20 transfer to the token contract with no native value', () => {
    const call = transferCall({ recipient, amount: 2_500_000n, token });
    expect(call.to).toBe(token);
    expect(call.value).toBe(0n);
    expect(decodeFunctionData({ abi: erc20Abi, data: call.data })).toEqual({
      functionName: 'transfer',
      args: [recipient, 2_500_000n],
    });
  });
});

describe('buildUnsignedTransaction', () => {
  it('builds an EIP-1559 transaction with the chain id from the table and the given nonce', () => {
    const raw = buildUnsignedTransaction({
      chainId: 84532,
      nonce: 41,
      call: transferCall({ recipient, amount: 10n ** 17n, token: null }),
      gas: 21_000n,
      fees: { maxFeePerGas: 30n, maxPriorityFeePerGas: 2n },
    });
    expect(raw.startsWith('0x02')).toBe(true);
    expect(parseTransaction(raw)).toMatchObject({
      type: 'eip1559',
      chainId: 84532,
      nonce: 41,
      to: recipient.toLowerCase(),
      value: 10n ** 17n,
      gas: 21_000n,
      maxFeePerGas: 30n,
      maxPriorityFeePerGas: 2n,
    });
  });
});

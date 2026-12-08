import { encodeFunctionData, erc20Abi, serializeTransaction, type Address, type Hex } from 'viem';

import type { FeePair } from './fees';

export interface Call {
  to: Address;
  value: bigint;
  data: Hex;
}

/** The call that moves `amount` of an asset: a plain transfer, or ERC-20 `transfer`. */
export function transferCall(input: {
  recipient: Address;
  amount: bigint;
  token: Address | null;
}): Call {
  if (input.token === null) return { to: input.recipient, value: input.amount, data: '0x' };
  return {
    to: input.token,
    value: 0n,
    data: encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [input.recipient, input.amount],
    }),
  };
}

/** An unsigned EIP-1559 transaction. Vigil builds no legacy or pre-EIP-155 transactions. */
export function buildUnsignedTransaction(input: {
  chainId: number;
  nonce: number;
  call: Call;
  gas: bigint;
  fees: FeePair;
}): Hex {
  return serializeTransaction({
    type: 'eip1559',
    chainId: input.chainId,
    nonce: input.nonce,
    to: input.call.to,
    value: input.call.value,
    data: input.call.data,
    gas: input.gas,
    maxFeePerGas: input.fees.maxFeePerGas,
    maxPriorityFeePerGas: input.fees.maxPriorityFeePerGas,
  });
}

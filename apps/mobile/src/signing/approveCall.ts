import { decodeAbiParameters, isHex, type Address, type Hex } from 'viem';

import type { Call } from '../send/transaction';

const approveSelector = '0x095ea7b3';

export interface Erc20Approve {
  token: Address;
  spender: Address;
  amount: bigint;
}

/**
 * The call, if it is an ERC-20 `approve` with no value. Whether the amount is broad is the
 * core's call, because it depends on the token.
 */
export function approveOf(call: Call): Erc20Approve | null {
  const data: Hex = call.data;
  if (call.value !== 0n || !isHex(data) || data.length !== 10 + 128) return null;
  if (!data.toLowerCase().startsWith(approveSelector)) return null;
  try {
    const [spender, amount] = decodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }],
      `0x${data.slice(10)}`,
    );
    return { token: call.to, spender, amount };
  } catch {
    return null;
  }
}

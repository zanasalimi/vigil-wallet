import { decodeAbiParameters, isHex, type Address, type Hex } from 'viem';

import { isUnlimitedAmount } from '../money/unlimited';
import type { Call } from '../send/transaction';

const approveSelector = '0x095ea7b3';

export interface UnlimitedApprove {
  token: Address;
  spender: Address;
  amount: bigint;
}

/** The call, if it is an ERC-20 `approve` with no value and an amount of at least 2^128. */
export function unlimitedApprove(call: Call): UnlimitedApprove | null {
  const data: Hex = call.data;
  if (call.value !== 0n || !isHex(data) || data.length !== 10 + 128) return null;
  if (!data.toLowerCase().startsWith(approveSelector)) return null;
  try {
    const [spender, amount] = decodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }],
      `0x${data.slice(10)}`,
    );
    return isUnlimitedAmount(amount) ? { token: call.to, spender, amount } : null;
  } catch {
    return null;
  }
}

import { decodeAbiParameters, encodeFunctionData, parseAbi, type Address, type Hex } from 'viem';

import type { ReaderPair } from '../rpc/access';
import { permit2 } from './confirm';

const abi = parseAbi([
  'function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)',
]);

/**
 * One call to Permit2, answered by two sources that must agree exactly. The answer is returned
 * as the node sent it, for the core to read: JavaScript does not judge it.
 */
export async function readPermit2Allowance(pair: ReaderPair, data: Hex): Promise<Hex | null> {
  try {
    const [first, second] = await Promise.all(pair.map((reader) => reader.call(permit2, data)));
    if (first === undefined || first.toLowerCase() !== second?.toLowerCase()) return null;
    return first;
  } catch {
    return null;
  }
}

/**
 * The nonce Permit2 holds for this owner, token and spender, read from two sources that must
 * agree. A permit signed earlier names the nonce it was made for, so moving the nonce past it
 * is what kills the permit; a wrong figure would leave it alive, so a disagreement is no answer.
 */
export async function readPermit2Nonce(
  pair: ReaderPair,
  owner: Address,
  token: Address,
  spender: Address,
): Promise<bigint | null> {
  const data = encodeFunctionData({
    abi,
    functionName: 'allowance',
    args: [owner, token, spender],
  });
  const answer = await readPermit2Allowance(pair, data);
  if (answer === null) return null;
  try {
    const [, , nonce] = decodeAbiParameters(
      [{ type: 'uint160' }, { type: 'uint48' }, { type: 'uint48' }],
      answer,
    );
    return BigInt(nonce);
  } catch {
    return null;
  }
}

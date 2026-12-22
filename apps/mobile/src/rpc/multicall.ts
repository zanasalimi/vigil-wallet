import { decodeFunctionResult, encodeFunctionData, parseAbi, type Address, type Hex } from 'viem';

import type { ChainReader } from './reader';

/** Multicall3 is deployed at this address on every chain Vigil supports. */
export const multicall3: Address = '0xcA11bde05977b3631167028862bE2a173976CA11';

export const multicallAbi = parseAbi([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])',
  'function getCurrentBlockTimestamp() view returns (uint256 timestamp)',
]);

export interface BatchedCall {
  to: Address;
  data: Hex;
}

/** Asks Multicall3 for the timestamp of the block the batch is read at. */
export const blockTimestampCall: BatchedCall = {
  to: multicall3,
  data: encodeFunctionData({ abi: multicallAbi, functionName: 'getCurrentBlockTimestamp' }),
};

/**
 * Reads `calls` in one request, all at the same block. A call that reverts fails the whole
 * batch, so a partial answer can never be mistaken for a complete one.
 */
export async function readTogether(
  reader: Pick<ChainReader, 'call'>,
  calls: readonly BatchedCall[],
): Promise<Hex[]> {
  const data = encodeFunctionData({
    abi: multicallAbi,
    functionName: 'aggregate3',
    args: [calls.map((call) => ({ target: call.to, allowFailure: false, callData: call.data }))],
  });
  const returned = await reader.call(multicall3, data);
  const results = decodeFunctionResult({
    abi: multicallAbi,
    functionName: 'aggregate3',
    data: returned,
  });
  if (results.length !== calls.length || results.some((result) => !result.success)) {
    throw new Error('Multicall3 answered a different batch than asked');
  }
  return results.map((result) => result.returnData);
}

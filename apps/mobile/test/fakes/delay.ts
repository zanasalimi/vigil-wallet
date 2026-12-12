import { decodeFunctionData, type ContractFunctionName, type Hex } from 'viem';

import { delayAbi } from '../../src/vaults/delayAbi';

/** Decodes a call to the delay module; a call without arguments reads as nonce zero. */
export function decodeDelayCall(data: Hex): {
  functionName: ContractFunctionName<typeof delayAbi>;
  nonce: bigint;
} {
  const decoded = decodeFunctionData({ abi: delayAbi, data });
  // viem types `args` as always present, but it is undefined for a function with no inputs.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  const first: unknown = decoded.args?.[0];
  return { functionName: decoded.functionName, nonce: typeof first === 'bigint' ? first : 0n };
}

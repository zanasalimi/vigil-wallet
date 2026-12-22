import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi } from 'viem';

import { multicall3 } from '../../src/rpc/multicall';
import type { ChainReader } from '../../src/rpc/reader';

/** Kept apart from the app's own copy so a test decodes what the app encodes with an independent ABI. */
export const multicallAbi = parseAbi([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) returns ((bool success, bytes returnData)[])',
]);

const unreachable = (name: string) => () => Promise.reject(new Error(`${name} not stubbed`));

/** A reader whose every call fails unless a test supplies it. */
export function fakeReader(url: string, overrides: Partial<ChainReader> = {}): ChainReader {
  return {
    url,
    chainId: unreachable('chainId'),
    head: unreachable('head'),
    blockTime: unreachable('blockTime'),
    balance: unreachable('balance'),
    transactionCount: unreachable('transactionCount'),
    code: unreachable('code'),
    codeAt: unreachable('codeAt'),
    priorityFee: unreachable('priorityFee'),
    estimateGas: unreachable('estimateGas'),
    l1Fee: unreachable('l1Fee'),
    tokenBalances: unreachable('tokenBalances'),
    tokenMetadata: unreachable('tokenMetadata'),
    ensAddress: unreachable('ensAddress'),
    transferLogs: unreachable('transferLogs'),
    queueLogs: unreachable('queueLogs'),
    moduleExecutions: unreachable('moduleExecutions'),
    transactionCall: unreachable('transactionCall'),
    transaction: unreachable('transaction'),
    receipt: unreachable('receipt'),
    broadcast: unreachable('broadcast'),
    call: unreachable('call'),
    storageAt: unreachable('storageAt'),
    feeHistory: unreachable('feeHistory'),
    ...overrides,
  };
}

/**
 * Lets a reader whose `call` answers single contract reads also answer a Multicall3 batch of them,
 * as a node would. `timestamp` is what the batch reports as the block time.
 */
export function answerBatches(
  single: ChainReader['call'],
  timestamp: () => bigint = () => 0n,
): ChainReader['call'] {
  return async (to, data) => {
    if (to.toLowerCase() !== multicall3.toLowerCase()) return single(to, data);
    const decoded = decodeFunctionData({ abi: multicallAbi, data });
    const clock = encodeAbiParameters([{ type: 'uint256' }], [timestamp()]);
    const results = await Promise.all(
      decoded.args[0].map(async (call) => ({
        success: true,
        returnData:
          call.target.toLowerCase() === multicall3.toLowerCase()
            ? clock
            : await single(call.target, call.callData),
      })),
    );
    return encodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', result: results });
  };
}

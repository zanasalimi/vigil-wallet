import type { ChainReader } from '../../src/rpc/reader';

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
